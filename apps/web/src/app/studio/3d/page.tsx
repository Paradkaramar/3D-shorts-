import { StudioShell } from "@/components/studio-shell";
import { Studio3DWorkspace } from "@/components/three-d/studio-3d-workspace";

export default function ThreeDAnimationStudioPage() {
  return (
    <StudioShell
      title="3D Animation Studio"
      subtitle="Real-time Three.js viewport with Beginner & Advanced modes, GLB import, expressions, timeline & WebM export"
    >
      <Studio3DWorkspace />
    </StudioShell>
  );
}
