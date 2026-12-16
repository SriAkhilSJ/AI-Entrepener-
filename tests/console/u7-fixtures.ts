export {
  insertMetricFactIfAbsent,
  insertPlaybookEntry,
  insertPlaybookEvidenceRow,
  insertWeeklyAnalysis,
} from '../../src/foundation/learning/repo';
export { learningPlanChanges } from '../../src/foundation/db/u7-schema';
import type { Db } from '../../src/db/client';
import { listReviewItems } from '../../src/foundation/content/reviewDesk';

export async function reviewItemsFromRepo(db: Db, projectId: string) {
  return listReviewItems(db, projectId, { limit: 50 });
}
