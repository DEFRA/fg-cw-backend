import { pageRoutes } from "./pages.routes.js";

// Pages configured beside a case type's case list, each served by the page
// type its configuration names (see models/page-types.js).
export const pages = {
  name: "pages",
  register(server) {
    server.route(pageRoutes);
  },
};
