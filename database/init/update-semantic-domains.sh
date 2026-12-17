#! /usr/bin/bash
# Record the import, and only on success: a partial import leaves the
# collections non-empty but incomplete. Recorded by the script, so a manual run
# counts as an import too.
#
# Exit non-zero on the first failure, for the postStart hook to handle.
set -eo pipefail

# The record is keyed on this checksum, so updated files are imported on the
# next container start. Taken before the import: only what was imported is
# recorded. The postStart hook checksums the same files the same way.
checksum="$(sha256sum /data/semantic-domains/tree.json /data/semantic-domains/nodes.json | sha256sum | cut -d ' ' -f 1)"

# Details first: a domain cannot be browsed to until it is in the tree, so if
# either import fails, no browsable domain is left without its details.
mongoimport -d CombineDatabase -c SemanticDomains /data/semantic-domains/nodes.json --mode=merge --upsertFields=id,guid,lang
mongoimport -d CombineDatabase -c SemanticDomainTree /data/semantic-domains/tree.json --mode=merge --upsertFields=id,guid,lang

mongosh --quiet --host 127.0.0.1 --eval "db.getSiblingDB('CombineDatabase').SemanticDomainImportStatus.replaceOne({ _id: 'semantic-domains' }, { _id: 'semantic-domains', completed: true, checksum: '${checksum}' }, { upsert: true });"
