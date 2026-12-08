import { WorkReviewHome } from "@/components/work-review/work-review-home";

export default async function WorkReviewMeetingsPage({searchParams}: {
  searchParams: Promise<{upload?: string | string[]}>;
}) {
  const openUpload = (await searchParams).upload === "1";
  return <WorkReviewHome key={openUpload ? "upload" : "directory"} initialUpload={openUpload} />;
}
