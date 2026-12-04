import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import type { DailyReflectionRepository } from "./repository";

type CardDetail = ReturnType<DailyReflectionRepository["readWorkingCardWithEvidence"]>;
type Lifecycle = Pick<CardDetail["card"], "memoryLifecycleStatus" | "memoryLifecycleVersion" | "memoryLifecycleUpdatedAt">;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function workingCardSourceVersion({ card, evidence }: CardDetail) {
  const { memoryLifecycleStatus: _status, memoryLifecycleVersion: _version, memoryLifecycleUpdatedAt: _date, ...workingCard } = card;
  return hash({ kind: "working-card", card: workingCard, evidence });
}

export function matchesWorkingCardSource(db: Database.Database, detail: CardDetail, version: string) {
  if (workingCardSourceVersion(detail) === version || hash(detail) === version) return true;

  // Earlier explicit links hashed the entire card, including the separate memory lifecycle.
  // Verify the same live content, work version and evidence against its recorded lifecycle
  // at the time of linking. Never rewrite old links or accept a match on card ID alone.
  const matches = (state: Lifecycle) => hash({ ...detail, card: { ...detail.card, ...state } }) === version;
  if (matches({ memoryLifecycleStatus: "not_admitted", memoryLifecycleVersion: 0, memoryLifecycleUpdatedAt: null })) return true;
  if (detail.card.memoryLifecycleVersion === 0) return false;
  const history = db.prepare(`
    WITH admissions AS (
      SELECT e.created_at, row_number() OVER (ORDER BY e.created_at, e.id) AS revision
      FROM dr_memory_proposals p JOIN dr_memory_proposal_events e
        ON e.account_id = p.account_id AND e.proposal_id = p.id
      WHERE p.account_id = @account AND p.card_id = @card AND e.event_type IN ('admitted', 'recovered')
    )
    SELECT 'active' AS memoryLifecycleStatus, revision AS memoryLifecycleVersion, created_at AS memoryLifecycleUpdatedAt FROM admissions
    UNION
    SELECT 'active', 1, updated_at FROM dr_candidate_admission_receipts
      WHERE account_id = @account AND candidate_id = @card AND status IN ('admitted', 'already_admitted')
    UNION
    SELECT 'revocation_requested', requested_lifecycle_version + 1, created_at FROM dr_working_card_memory_revocation_operations
      WHERE account_id = @account AND card_id = @card
  `).all({ account: detail.card.accountId, card: detail.card.id }) as Lifecycle[];
  return history.some(matches);
}
