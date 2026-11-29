import type { SceneSpec } from "./world/scene";
import { WorldScene } from "./world/world-scene";
import styles from "./page-head.module.css";

type Art =
  | { scene: SceneSpec; label: string; caption?: string } // a snapshot of the live world
  | { src: string; width: number; height: number; scale: number }; // a piece of the game's art, at a whole-number scale

/** The top of every content page, in the landing's language: the morning sky, the title in soil ink, the page's
 *  own Old Hand as a sticker, and the art the page is about. It meets the page on a dithered seam. */
export function PageHead({ title, sub, sticker, art, children }: {
  title: React.ReactNode; sub?: React.ReactNode; sticker: string; art?: Art; children?: React.ReactNode;
}) {
  return (
    <>
      <header className={styles.band}>
        <div className={`container ${styles.inner} ${art ? styles.withArt : ""}`}>
          <div className={styles.copy}>
            <h1 className={`pixel ${styles.title}`}>{title}</h1>
            {sub ? <p className={styles.sub}>{sub}</p> : null}
            {children}
          </div>
          {art && "scene" in art ? (
            <figure className={styles.polaroid}>
              <WorldScene scene={art.scene} label={art.label} maxScale={3} controls={false} />
              {art.caption ? <figcaption className="label">{art.caption}</figcaption> : null}
              <img className={styles.sticker} src={sticker} alt="" width={64} height={64} />
            </figure>
          ) : art ? (
            <div className={styles.art}>
              <img src={art.src} alt="" width={art.width * art.scale} height={art.height * art.scale} />
              <img className={styles.sticker} src={sticker} alt="" width={64} height={64} />
            </div>
          ) : (
            <img className={`${styles.sticker} ${styles.alone}`} src={sticker} alt="" width={64} height={64} />
          )}
        </div>
      </header>
      <div className={styles.seam} aria-hidden="true" />
    </>
  );
}
