import { StudioShell } from "@/components/studio-shell";
import { UnifiedWorkspace } from "@/components/unified-workspace";

export default function VideoStudioPage() {
  return (
    <StudioShell
      title="AI Video Studio"
      subtitle="Prompt-to-Video & Image-to-Video with camera control, first/last frames & direct Video Merge handoff"
    >
      <UnifiedWorkspace initialCreationTab="prompt-to-video" />
    </StudioShell>
  );
}
