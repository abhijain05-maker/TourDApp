// The specifications hang on the project without a foreign key (they can also exist without a project): deleting a project
// removes its own. Guidelines and Word templates are shared and stay.
import cds from '@sap/cds'

export async function deleteSpecData(projectID) {
  if (projectID) await cds.ql.DELETE.from(cds.entities('techgen').GenerationRequests).where({ project_ID: projectID })
}
