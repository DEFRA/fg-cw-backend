import { cleanTheListRoutes } from "./routes/clean-the-list.routes.js";

// Clean the list: finding and resolving applications that share a grouping
// key, such as an SBI. It reads cases and workflows from the cases module and
// writes only its own issues, plus a customer contact note on each case.
export const dedupe = {
  name: "dedupe",
  register(server) {
    server.route(cleanTheListRoutes);
  },
};
