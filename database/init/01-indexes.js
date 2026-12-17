// Runs from the Kubernetes postStart hook on every container start (see
// deploy/helm/thecombine/charts/database/templates/database.yaml), so keep
// every operation here idempotent.

const combineDb = db.getSiblingDB("CombineDatabase");

// The backend queries EditsCollection by projectId+userEditId (list all edits
// in a UserEdit) and by projectId+userEditId+guid (update a single edit).
combineDb.EditsCollection.createIndex({ projectId: 1, userEditId: 1, guid: 1 });
print(
  "Ensured index { projectId: 1, userEditId: 1, guid: 1 } on EditsCollection."
);

// The backend filters FrontierCollection by projectId, often with a semantic
// domain id.
combineDb.FrontierCollection.createIndex({
  projectId: 1,
  "senses.SemanticDomains.id": 1,
});
print(
  'Ensured index { projectId: 1, "senses.SemanticDomains.id": 1 } on FrontierCollection.'
);

// The semantic domain import looks up every document it upserts by lang+id+guid,
// and the backend filters by lang+id or by lang.
combineDb.SemanticDomainTree.createIndex({ lang: 1, id: 1, guid: 1 });
combineDb.SemanticDomains.createIndex({ lang: 1, id: 1, guid: 1 });
print(
  "Ensured index { lang: 1, id: 1, guid: 1 } on SemanticDomainTree and SemanticDomains."
);
