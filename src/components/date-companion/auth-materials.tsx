import { ArchiveIndex, DateLetterSurface, DewDrop } from "@/components/product-system/space-entry-surface";
import styles from "./auth-materials.module.css";

// Each root has a stable local origin on the paper's top edge. The public
// decoration has no link, event listener or dependency on product data.
export function AuthMaterials({ poses }: { poses?: string[] }) {
  return (
    <div className={styles.materials} aria-hidden="true" inert>
      <div data-auth-layer="letter" style={poses && { transform: poses[0] }} className={styles.letter}>
        <div className={styles.reverse}><DateLetterSurface taped={false} /></div>
      </div>
      {poses ? <div className={styles.materials} data-auth-bundle=""><Backs poses={poses} /></div> : <Backs />}
    </div>
  );
}

// Keep all three backs in one composited layer during the brief handoff.
// Independent fades would let the spine show through the opaque folder.
function Backs({ poses }: { poses?: string[] }) {
  return (
    <>
      <div data-auth-layer="glass" style={poses && { transform: poses[1] }} className={styles.glass}>
        <DewDrop size="large" />
        <DewDrop size="small" />
      </div>
      <div data-auth-layer="archive" style={poses && { transform: poses[2] }} className={styles.archive}>
        <span className={styles.board} />
        <span className={styles.divider} />
        <ArchiveIndex className={styles.tab} />
        <span className={styles.leaf} />
      </div>
      <div data-auth-layer="book" style={poses && { transform: poses[3] }} className={styles.book}>
        <span className={styles.spine} />
      </div>
    </>
  );
}
