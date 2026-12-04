import { Link, useLocation } from "react-router-dom";
import PageNav from "../components/PageNav";
import styles from "./PageNotFound.module.css";

export default function PageNotFound() {
  const { pathname } = useLocation();
  return (
    <>
      <PageNav />
      <main className={styles.page}>
        <span className={styles.eyebrow}>✦ 404 ✦</span>
        <h1 className={styles.heading}>
          this page <em>vanished</em>
        </h1>
        <div className={styles.divider}>✦</div>
        <p className={styles.text}>
          there&apos;s nothing at <code className={styles.path}>{pathname}</code>.
          maybe the spell went wrong, or it was never here at all.
        </p>
        <Link to="/" className={styles.home}>
          ← back home
        </Link>
      </main>
    </>
  );
}
