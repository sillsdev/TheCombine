#! /usr/bin/env bash
set -eo pipefail

#########################################################################################
#
# install-combine.sh is intended to install The Combine on an Ubuntu-based Linux machine.
# It should only be executed directly by developers. For general users, it is packaged in
# a stand-alone installer (see ./installer/README.md or ./installer/README.pdf).
#
# The options for this script and for the packaged installer are the same. Note that some
# additional dev options are available that aren't documented in the readme file:
#   - debug - show more verbose output for debugging.
#   - single-step - run the next "step" in the installation process and stop.
#   - start-at <step-name> - start at the step named <step-name> and run to completion.
#
# The WAIT_TIMEOUT_SECONDS environment variable overrides how long the "Wait-for-combine"
# step waits for the deployments to become available. The check that follows it has a
# short budget of its own, since it normally passes at once.
#
#########################################################################################

# Warning and Error reporting functions
warning () {
  echo "WARNING: $1" >&2
}
error () {
  echo "ERROR: $1" >&2
  # Set ERROR_HINT where an error has a remedy that the message cannot assume
  if [ -n "${ERROR_HINT}" ] ; then
    echo "  ${ERROR_HINT}" >&2
  fi
  exit 1
}

# Set the environment variables that are required by The Combine. In addition,
# the values are stored in a file so that they do not need to be re-entered on
# subsequent installations.
set-combine-env () {
  if [ ! -f "${CONFIG_DIR}/env" ] ; then
    # Generate JWT Secret Key
    COMBINE_JWT_SECRET_KEY=`LC_ALL=C tr -dc 'A-Za-z0-9*\-_@!' </dev/urandom | head -c 64; echo`
    # Collect values from user
    read -p "Enter AWS_ACCESS_KEY_ID: " AWS_ACCESS_KEY_ID
    read -p "Enter AWS_SECRET_ACCESS_KEY: " AWS_SECRET_ACCESS_KEY
    # Trim whitespace (tabs and newlines cause the installer to fail)
    AWS_ACCESS_KEY_ID="$(printf '%s' "$AWS_ACCESS_KEY_ID" | xargs)"
    AWS_SECRET_ACCESS_KEY="$(printf '%s' "$AWS_SECRET_ACCESS_KEY" | xargs)"
    # Write collected values and static values to config file
    cat <<.EOF > ${CONFIG_DIR}/env
    export COMBINE_JWT_SECRET_KEY="${COMBINE_JWT_SECRET_KEY}"
    export AWS_DEFAULT_REGION="us-east-1"
    export AWS_ACCESS_KEY_ID="${AWS_ACCESS_KEY_ID}"
    export AWS_SECRET_ACCESS_KEY="${AWS_SECRET_ACCESS_KEY}"
.EOF
    chmod 600 ${CONFIG_DIR}/env
  fi
  source ${CONFIG_DIR}/env
}

# Create the virtual environment needed by the Python installation scripts
create-python-venv () {
  cd $DEPLOY_DIR
  # Install required packages
  sudo apt install -y python3-pip python3-venv

  #####
  # Setup Python virtual environment
  echo "Setting up venv in ${DEPLOY_DIR}"
  python3 -m venv venv
  source venv/bin/activate
  echo "Install pip and pip-tools"
  python -m pip $((( DEBUG == 0)) && echo "-q") install pip==26.0.1 pip-tools==7.5.3
  echo "Install dependencies"
  python -m piptools sync $((( DEBUG == 0)) && echo "-q") requirements.txt
}

# Install Kubernetes engine and other supporting software
install-kubernetes () {
  # Let the user know what to expect
  cat << .EOM

  The next step sets up the software environment and WiFi Access Point
  for The Combine.  You will be prompted for your password with the prompt:

     BECOME password:
     
.EOM
  #####
  # Setup Kubernetes environment and WiFi Access Point
  cd ${DEPLOY_DIR}/ansible

  # Set -e/--extra-vars for ansible-playbook
  K8S_USER=$(whoami)
  echo "Install Kubernetes with user: ${K8S_USER}"
  EXTRA_VARS="-e k8s_user=${K8S_USER}"
  if [ -d "${DEPLOY_DIR}/airgap-images" ] ; then
    EXTRA_VARS="${EXTRA_VARS} -e install_airgap_images=True"
  fi
  
  export ANSIBLE_ALLOW_BROKEN_CONDITIONALS=True
  ansible-playbook playbook_desktop_setup.yml -K ${EXTRA_VARS} $(((DEBUG == 1)) && echo "-vv")
}

# Set the KUBECONFIG env var so the cluster can be reached by the installation
# scripts. It also starts the k3s service if it is not already running.
set-k3s-env () {
  #####
  # Setup kubectl configuration file
  K3S_CONFIG_FILE=${HOME}/.kube/config
  if [ ! -e ${K3S_CONFIG_FILE} ] ; then
    error "Kubernetes (k3s) configuration file is missing."
  fi
  export KUBECONFIG=${K3S_CONFIG_FILE}
  #####
  # Start k3s if it is not running
  if ! systemctl is-active $(((DEBUG == 0)) && echo "--quiet") k3s ; then
    sudo systemctl start k3s
  fi
}

# Install the public charts used by The Combine
install-base-charts () {
  set-k3s-env
  #####
  # Install base helm charts
  helm repo add stable https://charts.helm.sh/stable
  helm repo add bitnami https://charts.bitnami.com/bitnami

  #####
  # Setup required cluster services
  cd ${DEPLOY_DIR}
  . venv/bin/activate
  cd ${DEPLOY_DIR}/scripts
  if [ -d "${DEPLOY_DIR}/airgap-charts" ] ; then
    ./setup_cluster.py ${SETUP_OPTS} --chart-dir ${DEPLOY_DIR}/airgap-charts
  else
    ./setup_cluster.py ${SETUP_OPTS}
  fi
  deactivate
}

# Install The Combine
install-the-combine () {
  #####
  # Setup The Combine
  cd ${DEPLOY_DIR}
  . venv/bin/activate
  cd ${DEPLOY_DIR}/scripts
  set-combine-env
  set-k3s-env
  ./setup_combine.py \
    $(((DEBUG == 1)) && echo "--debug") \
    --repo public.ecr.aws/thecombine \
    --tag ${COMBINE_VERSION} \
    --target desktop \
    ${SETUP_OPTS}
  deactivate
}

# Start a wait of $1 seconds, keeping the budget for check-wait-deadline to report.
start-wait () {
  WAIT_BUDGET=$1
  WAIT_DEADLINE=$(( SECONDS + WAIT_BUDGET ))
}

# Exit if the deadline for the current wait has passed, printing the state of
# the pods so that the user has somewhere to start looking. $1 names what is
# still being waited for and $2 optionally replaces the default error hint.
check-wait-deadline () {
  if (( SECONDS < WAIT_DEADLINE )) ; then
    return 0
  fi
  echo "Current state of the pods in the 'thecombine' namespace:" >&2
  kubectl -n thecombine get pods --request-timeout=10s >&2 || true
  ERROR_HINT="${2:-Rerun the installer to resume waiting; nothing needs to be undone.}"
  # The deadline covers the whole wait, so report what it was still waiting for
  # rather than implying that $1 alone had the full timeout.
  error "Timed out after ${WAIT_BUDGET}s; still waiting for $1."
}

# Wait until all The Combine deployments are available. One deadline covers all
# of them, so the database, which is not available until its postStart hook has
# imported the semantic domains, leaves the rest of them less time.
wait-for-combine () {
  set-k3s-env
  start-wait "${WAIT_TIMEOUT_SECONDS}"
  # The database is checked first because everything else depends on it and it
  # is the slowest to come up on a first install.
  for deployment in database backend frontend maintenance ; do
    echo "Waiting for deployment/${deployment}."
    until kubectl -n thecombine get deployment/${deployment} > /dev/null 2>&1 ; do
      check-wait-deadline "deployment/${deployment}"
      sleep 5
    done
    # "kubectl wait" returns at once, rather than blocking for its timeout, when
    # the API is unreachable or the deployment is gone, so pace the retries.
    until kubectl -n thecombine wait --for=condition=Available \
        --timeout=1m deployment/${deployment} > /dev/null 2>&1 ; do
      check-wait-deadline "deployment/${deployment}"
      echo "  still waiting for deployment/${deployment}."
      sleep 5
    done
  done
}

# Check that the database has recorded a completed semantic domain import, which
# is redone on the next pod start if it was interrupted, so that the shutdown
# below does not silently cost the user another import.
#
# The import runs from the database's postStart hook, and the kubelet does not
# report a container ready until its hook returns, so wait-for-combine has
# already waited the import out and this normally passes on its first check. It
# is here for what that wait cannot see: a database pod that an install left
# running, and so never ran the hook, with no import recorded. Nothing will write
# the record then, so the wait is short and ends in the hint below.
wait-for-semantic-domains () {
  echo "Waiting for the semantic domain import."
  start-wait "${IMPORT_CHECK_TIMEOUT_SECONDS}"
  import_done="quit(db.getSiblingDB('CombineDatabase').SemanticDomainImportStatus.countDocuments({ _id: 'semantic-domains', completed: true }) === 1 ? 0 : 1)"
  # Rerunning the installer does not restart the database pod, so it does not
  # start an import that never ran; point at the manual import instead.
  import_hint="Import the semantic domains manually with: kubectl -n thecombine exec deployment/database -- /opt/thecombine/update-semantic-domains.sh"
  # Each check starts a mongosh inside the database container, competing with the
  # import it is waiting on, so check infrequently.
  until kubectl -n thecombine exec deployment/database -- \
      mongosh --quiet --host 127.0.0.1 --eval "${import_done}" > /dev/null 2>&1 ; do
    check-wait-deadline "the semantic domain import" "${import_hint}"
    sleep 30
  done
}

# Set the next value for STATE and record it in the STATE_FILE
next-state () {
  STATE=$1
  if [[ "${STATE}" == "Done" ]] ; then
    # A recorded timeout is discarded here and by "clean", but deliberately
    # survives an install that failed or was restarted.
    rm -f ${STATE_FILE} ${TIMEOUT_FILE}
  else
    echo -n ${STATE} > ${STATE_FILE}
  fi
}

# Check the value ($2) given to an option ($1). Every value is checked before any
# option is applied, since applying one can record a new state.
check-opt-value () {
  case $1 in
    start-at)
      if [ -z "$2" ] ; then
        error "The start-at option requires a step name."
      fi
      ;;
    timeout)
      if [[ ! $2 =~ ^([0-9]+(\.[0-9]+)?(ns|us|µs|ms|s|m|h))+$ ]] ; then
        error "Invalid timeout, '$2'; see https://pkg.go.dev/time#ParseDuration for the format."
      fi
      if [[ $2 =~ ^(0+(\.0+)?(ns|us|µs|ms|s|m|h))+$ ]] ; then
        error "Invalid timeout, '$2'; the timeout must be greater than zero."
      fi
      ;;
    v*)
      if [[ ! $1 =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9-]+\.[0-9]+)?$ ]] ; then
        error "Invalid version number, $1"
      fi
      MAJOR_VERSION=${1%%.*}
      if (( 10#${MAJOR_VERSION#v} < 3 )) ; then
        # The charts assume a replica-set database (in v3+). Keep them working
        # with v3.0.0 images rather than raising this minimum; guard any chart
        # step (e.g., the database postStart) that needs newer image content.
        error "Unsupported version, $1; this installer requires v3.0.0 or later."
      fi
      ;;
  esac
  # A failed test at the end would stop the script, so succeed explicitly
  return 0
}

# Verify that the required network devices have been setup for Kubernetes cluster
wait-for-k8s-interfaces () {
  echo "Waiting for k8s interfaces: $@"
  for interface in $@ ; do
    while ! ip link show $interface > /dev/null 2>&1 ; do
      sleep 1
    done
  done
  echo "Interfaces ready"
}

#####
# Setup initial variables
DEPLOY_DIR=$( cd -- "$( dirname -- "${BASH_SOURCE[0]}" )/.." &> /dev/null && pwd )
# Create directory for configuration files 
CONFIG_DIR=${HOME}/.config/combine
mkdir -p ${CONFIG_DIR}
SINGLE_STEP=0
IS_SERVER=0
DEBUG=0
ERROR_HINT=""
# Only a timeout given as an option is checked for a valid format, so ignore
# any value that happens to be set in the environment.
HELM_TIMEOUT=""
# Maximum time to wait for each stage of The Combine to come up. A first install
# pulls several images and imports the semantic domains, so be generous.
WAIT_TIMEOUT_SECONDS=${WAIT_TIMEOUT_SECONDS:-3600}
# The deployments wait already covers the import, so this only covers one slow call.
IMPORT_CHECK_TIMEOUT_SECONDS=120

# See if we need to continue from a previous install
STATE_FILE=${CONFIG_DIR}/install-state
TIMEOUT_FILE=${CONFIG_DIR}/install-timeout
if [ -f ${STATE_FILE} ] ; then
  STATE=`cat ${STATE_FILE}`
else
  STATE=Pre-reqs
fi

# Check every option value before any option is applied
OPT_LIST=("$@")
for OPT_INDEX in "${!OPT_LIST[@]}" ; do
  check-opt-value "${OPT_LIST[OPT_INDEX]}" "${OPT_LIST[OPT_INDEX+1]}"
done

# Parse arguments to customize installation
while (( "$#" )) ; do
  OPT=$1
  case $OPT in
    clean)
      next-state "Pre-reqs"
      if [ -f ${CONFIG_DIR}/env ] ; then
        rm ${CONFIG_DIR}/env
      fi
      rm -f ${TIMEOUT_FILE}
      ;;
    debug)
      DEBUG=1
      ;;
    restart)
      next-state "Pre-reqs"
      ;;
    server)
      IS_SERVER=1
      ;;
    single-step)
      SINGLE_STEP=1
      ;;
    start-at)
      next-state $2
      shift
      ;;
    timeout)
      HELM_TIMEOUT=$2
      shift
      ;;
    uninstall)
      next-state "Uninstall-combine"
      ;;
    update|u)
      next-state "Install-combine"
      ;;
    v*)
      COMBINE_VERSION="$OPT"
      ;;
    *)
      warning "Unrecognized option: $OPT"
      ;;
  esac
  shift
done

# Check that we have a COMBINE_VERSION (not needed for uninstall)
if [[ "${STATE}" != "Uninstall-combine" && -z "${COMBINE_VERSION}" ]] ; then
  error "Combine version is not specified."
fi

SETUP_OPTS=""
if [ "${STATE}" != "Uninstall-combine" ] ; then
  # Prevent silently bad values: non-number (reads as 0); leading zero (octal).
  if [[ ! ${WAIT_TIMEOUT_SECONDS} =~ ^[1-9][0-9]*$ ]] ; then
    error "Invalid WAIT_TIMEOUT_SECONDS, '${WAIT_TIMEOUT_SECONDS}'; it must be a whole number greater than zero."
  fi
  # Every helm command runs after the restart that the Pre-reqs step usually
  # requires, so record a timeout and reuse it until the install finishes.
  if [ -z "${HELM_TIMEOUT}" ] ; then
    if [ -f ${TIMEOUT_FILE} ] ; then
      ERROR_HINT="Delete ${TIMEOUT_FILE} or install with the clean option."
      HELM_TIMEOUT=`cat ${TIMEOUT_FILE}` || error "Cannot read ${TIMEOUT_FILE}."
      check-opt-value timeout "${HELM_TIMEOUT}"
      ERROR_HINT=""
    fi
  else
    echo -n ${HELM_TIMEOUT} > ${TIMEOUT_FILE}
  fi
  if [ -n "${HELM_TIMEOUT}" ] ; then
    echo "Helm timeout: ${HELM_TIMEOUT}"
    SETUP_OPTS="--timeout ${HELM_TIMEOUT}"
  fi
fi

create-python-venv
# Step through the installation stages
while [ "$STATE" != "Done" ] ; do
  case $STATE in
    Pre-reqs)
      install-kubernetes
      wait-for-k8s-interfaces flannel.1 cni0
      next-state "Restart"
      ;;
    Restart)
      next-state "Base-charts"
      if [ -f /var/run/reboot-required ] ; then
        echo -e "***** Restart required *****\n"
        echo -e "Rerun The Combine installer after the system has been restarted.\n"
        read -p "Restart now? (Y/n) " RESTART
        if [[ -z $RESTART || $RESTART =~ ^[yY].* ]] ; then
          sudo reboot
        else
          # We don't call next-state because we don't want the $STATE_FILE removed;
          # we want the install script to resume with the recorded state.
          STATE=Done
        fi
      fi
      if [ "$SINGLE_STEP" == "1" ] ; then
        STATE=Done
      fi
      ;;
    Base-charts)
      install-base-charts
      next-state "Install-combine"
      if [ "$SINGLE_STEP" == "1" ] ; then
        STATE=Done
      fi
      ;;
    Install-combine)
      install-the-combine
      next-state "Wait-for-combine"
      if [ "$SINGLE_STEP" == "1" ] ; then
        STATE=Done
      fi
      ;;
    Wait-for-combine)
      # Wait until all The Combine deployments are up
      echo "Waiting for The Combine components to download and setup."
      echo "This may take some time depending on your Internet connection."
      echo "Press Ctrl-C to interrupt."
      wait-for-combine
      wait-for-semantic-domains
      echo "The Combine was successfully setup!"
      next-state "Shutdown-combine"
      if [ "$SINGLE_STEP" == "1" ] ; then
        STATE=Done
      fi
      ;;
    Shutdown-combine)
      # If not being installed as a server,
      if [[ $IS_SERVER != 1 ]] ; then
        # Shut down The Combine services. combinectl leaves them running rather
        # than kill them mid-shutdown, so stop here if it could not stop them.
        #
        # k3s still being active is the check rather than combinectl's exit
        # status, which can be zero with the cluster still up.
        combinectl stop || true
        if systemctl is-active --quiet k3s ; then
          ERROR_HINT="Rerun the installer to finish shutting down; nothing needs to be undone."
          error "Could not stop The Combine."
        fi
        # Disable The Combine services from starting at boot time
        sudo systemctl disable create_ap
        sudo systemctl disable k3s
      fi
      # Print the current status
      combinectl status
      next-state "Done"
      ;;
    Uninstall-combine)
      ${DEPLOY_DIR}/scripts/uninstall-combine.sh
      next-state "Done"
      ;;
    *)
      rm ${STATE_FILE}
      error "Unrecognized STATE: ${STATE}"
      ;;
  esac
done
