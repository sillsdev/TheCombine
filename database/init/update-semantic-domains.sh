#! /usr/bin/bash
# A partial import leaves the collections non-empty but incomplete, so record
# completion here and only on success. Doing it here rather than in the caller
# means a manual run also counts, and stops the next container start from
# redoing the whole import.
#
# Stop at the first failure and report it: The Combine cannot be used without the
# semantic domains, so the database's postStart hook restarts the container on a
# non-zero exit rather than leave a database that looks healthy without them.
set -eo pipefail

# The record is keyed on a checksum of the files, so a release that ships
# updated semantic domains is imported on the next container start instead of
# waiting to be noticed. It is taken before the import so that only what was
# imported can be recorded. The postStart hook checksums the same files the same
# way; that is repeated there rather than shared from here so that the hook
# still works with an image whose script predates the record.
checksum="$(sha256sum /data/semantic-domains/tree.json /data/semantic-domains/nodes.json | sha256sum | cut -d ' ' -f 1)"

mongoimport -d CombineDatabase -c SemanticDomainTree /data/semantic-domains/tree.json --mode=merge --upsertFields=id,guid,lang
mongoimport -d CombineDatabase -c SemanticDomains /data/semantic-domains/nodes.json --mode=merge --upsertFields=id,guid,lang

mongosh --quiet --host 127.0.0.1 --eval "db.getSiblingDB('CombineDatabase').SemanticDomainImportStatus.replaceOne({ _id: 'semantic-domains' }, { _id: 'semantic-domains', completed: true, checksum: '${checksum}' }, { upsert: true });"
