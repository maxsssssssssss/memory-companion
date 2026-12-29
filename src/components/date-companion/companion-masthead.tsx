import type { ComponentType, ComponentPropsWithoutRef, ReactNode } from "react";
import chrome from "./book-home-chrome.module.css";
import styles from "./date-companion.module.css";

export type MastLinkProps = ComponentPropsWithoutRef<"a"> & { href: string };
export type MastTab = { label: string; href?: string; active: boolean; onClick?: MastLinkProps["onClick"] };
type Props = {
  relationshipName: string;
  folio?: boolean;
  directoryHref?: string;
  productMenu: ReactNode;
  accountMenu: ReactNode;
  tabs: MastTab[];
  LinkComponent: ComponentType<MastLinkProps> | "a";
  actions: ReactNode;
};

/** Identity and routing belong to the caller. The four book views share the
 * same navigation tree, grid and menu slots at every width. */
export function CompanionMasthead({
  relationshipName, folio, directoryHref, productMenu, accountMenu, tabs, LinkComponent, actions
}: Props) {
  // Omit the whole secondary name when an ellipsis would leave its separator alone.
  const suffix = folio ? relationshipName.search(/\s*(?:[·・•…]+|\.{3,})/u) : -1;
  return <div data-companion-masthead="" className={chrome.mast}>
    <div className={`${styles.topBar} ${chrome.bar}`}>
      {productMenu}
      <div className={`${styles.topBarTools} ${chrome.tools}`}>
        <span className={styles.topBarNote}>
          <span className={chrome.product}>约会陪伴</span>{directoryHref
            ? <LinkComponent data-current-relationship className={chrome.relationship} href={directoryHref}
              title="查看全部人物" aria-label={"当前称呼 " + relationshipName + "，查看全部人物"}>{relationshipName}</LinkComponent>
            : <span data-current-relationship className={chrome.relationship} title={folio ? relationshipName : undefined}>
              {suffix > 0 ? <>{relationshipName.slice(0, suffix)}<span className={chrome.nameSuffix}>{relationshipName.slice(suffix)}</span></> : relationshipName}
            </span>}
        </span>
        {accountMenu}
      </div>
    </div>
    <nav className={chrome.nav} aria-label="约会陪伴页面">
      <div className={styles.navLinks}>{tabs.map(tab => {
        const className=`${styles.navLink} ${tab.active ? styles.navLinkActive : ""}`;
        return tab.href
          ? <LinkComponent key={tab.label} className={className} href={tab.href} onClick={tab.onClick} aria-current={tab.active ? "page" : undefined}>{tab.label}</LinkComponent>
          : <a key={tab.label} className={className} aria-disabled="true">{tab.label}</a>;
      })}</div>
      <div className={styles.navActions}>{actions}</div>
    </nav>
  </div>;
}
