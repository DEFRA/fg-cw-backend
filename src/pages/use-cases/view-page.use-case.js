import { pageTypeFor } from "../models/page-types.js";
import { findPage } from "./find-page.js";
import { pageContext } from "./page-navigation.js";

// Any page configured beside a case list, or one below it, served by the
// page type the configuration names.
export const viewPageUseCase = async (command) => {
  const { workflow, page } = await findPage(command);
  return pageTypeFor(page).view(command, pageContext(command, workflow));
};
