import Link from "next/link";
import { StudioShell } from "@/components/studio-shell";
import { FeatureArtworkStrip } from "@/components/feature-artwork-strip";
import { StyleThumbnailArtwork } from "@/components/studio-icons";
import { VISUAL_STYLES } from "@/lib/studio-data";

export default function ExploreGalleryPage() {
  return (
    <StudioShell
      title="Explore Gallery"
      subtitle="Original Studio3D feature artwork & curated visual style presets"
    >
      <div className="space-y-8">
        <FeatureArtworkStrip />

        <section className="space-y-4">
          <h3 className="font-display font-semibold text-sm text-[var(--text-secondary)] uppercase tracking-wider">
            Visual Style Presets (14)
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {VISUAL_STYLES.map((style) => (
              <div
                key={style.id}
                className="glass-card rounded-2xl p-3 space-y-3 flex flex-col hover:border-violet-400/40 transition-colors"
              >
                <StyleThumbnailArtwork style={style} className="w-full h-32" />
                <div className="flex-1 space-y-1 px-1">
                  <div className="font-display font-semibold text-sm">{style.name}</div>
                  <p className="text-xs text-[var(--text-secondary)]">{style.tagline}</p>
                </div>
                <Link
                  href="/studio/image"
                  className="rounded-xl py-2 text-center text-xs font-medium border border-[var(--border-subtle)] hover:border-cyan-400/50 transition-colors"
                >
                  Use Style in Studio
                </Link>
              </div>
            ))}
          </div>
        </section>
      </div>
    </StudioShell>
  );
}
