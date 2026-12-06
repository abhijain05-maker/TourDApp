// QuickReview's tables hold no foreign key to the project (so the other apps' service does not see them): deleting a
// project removes them here. Called by the tour service before it deletes the project.
import cds from '@sap/cds'

const { DELETE } = cds.ql

export async function deleteReviewData(projectID) {
  if (!projectID) return
  const { Findings, Reviews, Rules, Guidelines, Connections } = cds.entities('review')
  await DELETE.from(Findings).where({ project_ID: projectID })
  await DELETE.from(Reviews).where({ project_ID: projectID })
  await DELETE.from(Rules).where({ project_ID: projectID })
  await DELETE.from(Guidelines).where({ project_ID: projectID })
  await DELETE.from(Connections).where({ project_ID: projectID })
}
