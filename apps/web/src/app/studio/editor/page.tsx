import { StudioShell } from "@/components/studio-shell";
import { EditorWorkspace } from "@/components/video-editor/editor-workspace";

export default function VideoEditorPage() {
  return (
    <StudioShell
      title="Multi-Video Merge & Video Editing Studio"
      subtitle="Upload MP4/MOV/WebM, arrange multi-track clips, apply transitions, mix audio & render via FFmpeg"
    >
      <EditorWorkspace />
    </StudioShell>
  );
}
