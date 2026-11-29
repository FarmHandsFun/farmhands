import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { source } from "@/lib/source";
import { WEB } from "@/lib/site";

export default function Layout({ children }: LayoutProps<"/">) {
  return (
    <DocsLayout
      tree={source.getPageTree()}
      nav={{
        title: (
          <span className="fh-brand">
            <img src="/game/brand/logo.png" alt="" width={104} height={24} />
            <span className="fh-brand-docs">Docs</span>
          </span>
        ),
      }}
      links={[
        { text: "Walk the valley", url: `${WEB}/valley`, external: true },
        { text: "Security", url: `${WEB}/security`, external: true },
      ]}
    >
      {children}
    </DocsLayout>
  );
}
