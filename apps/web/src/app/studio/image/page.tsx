import { StudioShell } from "@/components/studio-shell";
import { UnifiedWorkspace } from "@/components/unified-workspace";

export default function ImageStudioPage() {
  return (
    <StudioShell
      title="AI Image Studio"
      subtitle="Prompt-to-Image & Image-to-Image with AI prompt enhancement, visual styles & 1K–4K export"
    >
      <UnifiedWorkspace initialCreationTab="prompt-to-image" />
    </StudioShell>
  );
}
