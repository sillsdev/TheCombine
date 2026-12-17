#!/usr/bin/env python3
"""
Restore The Combine from a backup stored in the AWS S3 service.

Restores The Combine database and backend files from a compressed tarball stored
in the AWS S3 service. This script only applies to instances of The Combine running
in a Kubernetes cluster. It can restore backups made from instances running under
Kubernetes or Docker. This script requires the following environment variables to
be set:
  AWS_ACCESS_KEY_ID         The Access Key for the AWS S3 bucket where the backups
                            are stored
  AWS_SECRET_ACCESS_KEY:    The Secret Key (password) for the Access Key above
  AWS_ACCOUNT:              The 12-digit AWS Account number for the S3 bucket
  AWS_DEFAULT_REGION:       The AWS region for the S3 bucket
  backend_files_subdir      sub-directory where The Combine backend stores its local
                            files (relative to the home directory of the user)
  db_files_subdir           sub-directory where the database dump is stored
  aws_bucket                AWS S3 bucket for backups
"""

import argparse
import logging
import os
from pathlib import Path
import re
import sys
import tarfile
import tempfile
from typing import List, NoReturn, Optional, Tuple

from aws_backup import AwsBackup
from combine_app import CombineApp
import humanfriendly
from maint_utils import check_env_vars, wait_for_dependents
from script_step import ScriptStep


def parse_args() -> argparse.Namespace:
    """Define command line arguments for parser."""
    parser = argparse.ArgumentParser(
        description="Restore The Combine database and backend files from a file in AWS S3.",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    parser.add_argument(
        "--verbose", action="store_true", help="Print intermediate values to aid in debugging"
    )
    parser.add_argument(
        "--clean", action="store_true", help="Clean out Backend files before restoring from backup"
    )
    parser.add_argument("--file", help="name of file in AWS S3 to be restored.")
    return parser.parse_args()


def aws_strip_bucket(obj_name: str) -> str:
    """Strip the bucket name from the beginning of the supplied object name."""
    match = re.match(r"^[^/]+/(.*)", obj_name)
    if match is not None:
        return match.group(1)
    return obj_name


# Once the database has been replaced, quitting leaves The Combine in a mixed state.
half_done_warning = (
    "The database has been restored but the backend files have not; "
    "re-run this script to finish the restore."
)


def fail(message: str, *, half_done: bool = False) -> NoReturn:
    """Log the reason the restore cannot continue and exit."""
    logging.error(message)
    if half_done:
        logging.error(half_done_warning)
    sys.exit(1)


def wait_for_combine(wait_time: int, *, half_done: bool = False) -> None:
    """Wait for the deployments the restore needs, exiting if they do not come up."""
    if not wait_for_dependents(
        [CombineApp.Component.Database.value, CombineApp.Component.Backend.value],
        timeout=wait_time,
    ):
        fail("The database or the backend is not available.", half_done=half_done)


def main() -> None:
    """Restore The Combine from a backup stored in the AWS S3 service."""
    args = parse_args()
    if args.verbose:
        logging.basicConfig(format="%(levelname)s:%(message)s", level=logging.DEBUG)
    else:
        logging.basicConfig(format="%(levelname)s:%(message)s", level=logging.INFO)
    # Look up the required environment variables
    aws_bucket, db_files_subdir, backend_files_subdir = check_env_vars(
        ["aws_bucket", "db_files_subdir", "backend_files_subdir"]
    )
    combine = CombineApp()
    aws = AwsBackup(bucket=aws_bucket)
    step = ScriptStep()
    wait_time = int(os.getenv("wait_time", 60))

    step.print("Make sure the database and backend are available.")
    wait_for_combine(wait_time)

    step.print("Prepare for the restore.")
    with tempfile.TemporaryDirectory() as restore_dir:
        restore_file = "combine-backup.tar.gz"

        if args.file:
            backup = args.file
        else:
            # Get the list of backups
            backup_list_output = [line for line in aws.list().stdout.strip().split("\n") if line]

            if len(backup_list_output) == 0:
                logging.warning(f"No backups available from {aws_bucket}")
                sys.exit(0)

            # Convert the list of backups to a more useful structure
            aws_backup_list: List[Tuple[str, str]] = []
            for backup_row in backup_list_output:
                backup_components = backup_row.split()
                # Check for a directory listing
                if re.match(r".*/$", backup_components[3]) is None:
                    aws_backup_list.append(
                        (
                            humanfriendly.format_size(int(backup_components[2])),
                            aws_strip_bucket(backup_components[3]),
                        )
                    )

            # Print out the list of backups to choose from. In the process,
            # update each line in the backup list to be the AWS S3 object name
            # and its (human-friendly) size.
            print("Backup List:")
            for i, backup_entry in enumerate(aws_backup_list):
                print(f"{i+1}: {backup_entry[1]} ({backup_entry[0]})")

            response = input(
                "Enter the number of the backup you would like to restore (0 = None):"
            )
            if response:
                backup_num = int(response)
            if not response or backup_num == 0:
                print("No backup selected.  Exiting.")
                sys.exit(0)
            backup = aws_backup_list[backup_num - 1][1]

        step.print(f"Fetch the selected backup, {backup}.")

        aws_proc = aws.pull(backup, Path(restore_dir) / restore_file)
        logging.debug(f"stderr:\n{aws_proc.stderr.strip()}")
        logging.debug(f"stdout:\n{aws_proc.stdout.strip()}")

        step.print("Unpack the backup.")
        os.chdir(restore_dir)
        with tarfile.open(restore_file, "r:gz") as tar:
            tar_dir = Path(".")

            def is_within_directory(directory: Path, target: Path) -> bool:
                abs_directory = Path(directory).absolute()
                abs_target = Path(target).absolute()

                prefix = Path(os.path.commonprefix([abs_directory, abs_target]))

                return prefix == abs_directory

            def safe_extract(
                tar: tarfile.TarFile,
                path: Path = tar_dir,
                members: Optional[List[tarfile.TarInfo]] = None,
                *,
                numeric_owner: bool = False,
            ) -> None:
                for member in tar.getmembers():
                    member_path = path / member.name
                    if not is_within_directory(path, member_path):
                        raise Exception("Attempted Path Traversal in Tar File")

                tar.extractall(path, members, numeric_owner=numeric_owner)

            safe_extract(tar)

        step.print("Locate the database and backend containers.")
        wait_for_combine(wait_time)
        db_pod = combine.get_pod_id(CombineApp.Component.Database)
        if not db_pod:
            fail("Cannot find the database container.")
        # Deliberately not kept: a rollout during the restore would invalidate this id.
        if not combine.get_pod_id(CombineApp.Component.Backend):
            fail("Cannot find the backend container.")

        step.print("Restore the database.")
        logging.debug(f"Copying {db_files_subdir} to {db_pod} ...")
        combine.cp_with_retry(
            [db_files_subdir, f"{db_pod}:/"], label=f"database dump ({db_files_subdir})"
        )

        logging.debug(f"Running mongorestore on {db_pod} ...")
        mongorestore_proc = combine.exec(
            db_pod, ["mongorestore", "--drop", "--gzip", f"--dir=/{db_files_subdir}"]
        )
        logging.debug(f"stderr:\n{mongorestore_proc.stderr.strip()}")
        logging.debug(f"stdout:\n{mongorestore_proc.stdout.strip()}")

        logging.debug(f"Removing {db_files_subdir} from {db_pod} ...")
        rm_proc = combine.exec(db_pod, ["rm", "-rf", f"/{db_files_subdir}"])
        logging.debug(f"stderr:\n{rm_proc.stderr.strip()}")
        logging.debug(f"stdout:\n{rm_proc.stdout.strip()}")

        step.print("Import the semantic domains of the database image.")
        # The backup's semantic domains can be older than the image's, and its import
        # record, or the lack of one, does not describe the restored domains. The
        # import only adds and updates, so languages only in the backup are kept.
        # The record is deleted first, so that if the import fails, the next
        # database start imports again.
        import_proc = combine.exec(
            db_pod,
            [
                "/bin/sh",
                "-c",
                "mongosh --quiet --host 127.0.0.1 --eval "
                "\"db.getSiblingDB('CombineDatabase').SemanticDomainImportStatus"
                ".deleteOne({ _id: 'semantic-domains' })\" "
                "&& /bin/bash /opt/thecombine/update-semantic-domains.sh",
            ],
            check_results=False,
        )
        logging.debug(f"stderr:\n{import_proc.stderr.strip()}")
        logging.debug(f"stdout:\n{import_proc.stdout.strip()}")
        if import_proc.returncode != 0:
            logging.warning(
                "Importing the semantic domains of the database image failed:\n"
                f"{import_proc.stderr.strip()}"
            )

        step.print("Copy the backend files.")
        # The database is already replaced, so failing here leaves the restore half done:
        # wait out any rollout rather than fail on a pod id that predates it.
        wait_for_combine(wait_time, half_done=True)
        backend_pod = combine.get_pod_id(CombineApp.Component.Backend, refresh=True)
        if not backend_pod:
            fail("Cannot find the backend container.", half_done=True)

        # if --clean option was used, delete the existing backend files
        if args.clean:
            logging.info(f"Cleaning out backend files in {backend_pod} ...")
            # we run the rm command inside a bash shell so that the shell will do wildcard
            # expansion
            clean_proc = combine.exec(
                backend_pod,
                ["/bin/bash", "-c", f"rm -rf /home/app/{backend_files_subdir}/*"],
            )
            logging.debug(f"stderr:\n{clean_proc.stderr.strip()}")
            logging.debug(f"stdout:\n{clean_proc.stdout.strip()}")

        # Iterate through every item in the backend subdirectory
        remote_subdir = f"{backend_pod}:/home/app/{backend_files_subdir}/"
        logging.debug(f"Copying contents of {backend_files_subdir} to {remote_subdir} ...")
        for item in os.listdir(backend_files_subdir):
            if item.startswith(".") or item == "lost+found":
                logging.debug(f"Skipping {item} ...")
                continue
            logging.debug(f"Copying {item} ...")
            local_item = os.path.join(backend_files_subdir, item)
            combine.cp_with_retry(
                [local_item, remote_subdir, "--no-preserve"],
                label=f"backend files for {item}",
            )


if __name__ == "__main__":
    main()
