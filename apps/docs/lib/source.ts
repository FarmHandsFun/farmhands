import { loader } from "fumadocs-core/source";
import { docs } from "collections/server";

// the docs live at the site root: docs.farmhands.fun/start, /skill, /guide/…
export const source = loader({ baseUrl: "/", source: docs.toFumadocsSource() });
