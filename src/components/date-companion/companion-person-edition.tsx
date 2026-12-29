"use client";

import Link from "next/link";
import type { DateCompanionPersonArchiveState } from "@/lib/client/date-companion-people";
import type { DateCompanionSessionValue } from "@/lib/client/date-companion-session";
import { bookPersonHref } from "@/lib/domain/date-companion-book-navigation";
import { useSettingsPath } from "./people-settings-path";
import { personIdentities } from "./companion-person-scrapbook-model";
import { CompanionPeople } from "./companion-people";
import { PersonRecordControls } from "./companion-person-record-controls";
import { bookMeetingTitle } from "./book-recap";
import { CompanionPersonScrapbook, PersonScrapbookLoading } from "./companion-person-scrapbook";
import { FolioStatus, PersonFolio } from "./person-folio";
import styles from "./companion-person-edition.module.css";

type Props = {
  session: DateCompanionSessionValue;
  accountId: string;
  relationshipId: string;
  screen: "people" | "person";
  personId: string | null;
  currentPersonId: string | null;
  section: string | null;
  archiveState: DateCompanionPersonArchiveState;
  retryArchive(): void;
};

export function CompanionPersonEdition({ session, accountId, relationshipId, screen, personId,
  currentPersonId, section, archiveState, retryArchive }: Props) {
  const directory = bookPersonHref(null, "directory");
  const relationship = session.viewModel.relationship;
  const forCurrent = personId !== null && personId === currentPersonId &&
    (!relationship || (relationship.status === "active" && relationship.id === relationshipId));
  const page = screen === "person" && personId ? bookPersonHref(personId) : directory;
  const meetingHref = (id: string) => "/date-companion/a/recap?" + new URLSearchParams({
    interaction: id
  });
  const managementHref = (kind: "people" | "privacy" | "records") => kind === "records" && forCurrent
    ? bookPersonHref(personId, "records") : bookPersonHref(null, "manage") + (kind === "privacy" ? "" : "#people-mapping-title");

  const manage = section === "manage" && screen === "people";
  const path = useSettingsPath(accountId, relationshipId, manage, section !== "records" && session.memoryBridgeState.status === "ready" &&
    (screen !== "person" || archiveState.status !== "loading" && archiveState.status !== "idle"), personId,
    manage && session.memoryBridgeState.status === "ready" ? session.memoryBridgeState.people : undefined);

  if (manage) return (
      <CompanionPeople back={path} peerWithdrawalRevision={session.peerWithdrawalRevision}
        active={relationship?.status === "active" && relationship.id === relationshipId} titleForRecord={id => {
        const record = session.viewModel.recap.history.find(item => item.relationshipInteractionId === id && item.sourceState !== "explicitly_deleted");
        return record ? bookMeetingTitle(record) : null;
      }} state={session.memoryBridgeState} mutationState={session.memoryMutationState}
        onCreatePerson={session.createConfirmedPerson} onSaveMapping={session.savePersonMapping}
        onSetRetention={session.setLongTermRetention} onPreviewWithdrawal={session.previewRetainedMemory} onPurge={session.purgeRetainedMemory}
        onRetry={session.syncInteractionMemory} onRefresh={() => session.ensureMemoryBridgeLoaded(true)}
        hrefFor={raw => {
          const url = new URL(raw, "http://localhost");
          if (url.pathname.endsWith("/recap")) return meetingHref(url.searchParams.get("interaction") ?? "");
          if (url.pathname === "/date-companion/a") return url.pathname;
          return directory;
        }} />
  );
  if (forCurrent && section === "records") {
    // Managing a saved meeting has the same scope as reopening it. The
    // person's long-term material projection omits recap-only meetings.
    const records = session.viewModel.recap.history;
    const people = session.memoryBridgeState?.status === "ready" ? session.memoryBridgeState.people : [];
    const person = people.find(p => p.id === personId);
    const identity = person && personIdentities(people)(person);
    return <section className="people-settings ps-management" data-person-folio="">
      <Link className="ps-back" href={page}>← {identity?.suffix ? "返回" + identity.label : "返回人物"}</Link>
      <div className="ps-heading"><h1 id="record-heading" tabIndex={-1}>管理相处记录</h1></div>
      <PersonRecordControls key={JSON.stringify([accountId,relationshipId,personId,session.peerWithdrawalRevision])} open confirmedInteractions={records} titleFor={bookMeetingTitle} mutationState={session.mutationState}
        onDeleteInteraction={async record => {
          if (record.relationshipInteractionId) await session.deleteInteraction(record.relationshipInteractionId);
        }} />
    </section>;
  }
  return <CompanionPersonScrapbook Cover={PersonFolio} screen={screen} session={session} accountId={accountId}
    relationshipId={relationshipId} personId={personId} archiveState={archiveState}
    onRetryArchive={retryArchive} directoryHref={directory} personHref={bookPersonHref}
    managementHref={managementHref} meetingHref={meetingHref} />;
}

export function PersonEditionReading({ error, retry, folio }: { error?: string; retry?: () => void; folio?: boolean }) {
  if (!error) return <PersonScrapbookLoading folio={folio} />;
  const failure = <section className={styles.controls} role="alert">
    <h2>人物资料暂时无法读取</h2><p>{error}</p><button type="button" onClick={retry}>重新读取</button>
  </section>;
  return folio ? <FolioStatus>{failure}</FolioStatus> : failure;
}
