import { pageTypeFor } from "../models/page-types.js";
import { findPage } from "./find-page.js";
import { pageContext } from "./page-navigation.js";

// A form posted from a configured page, handled by its page type.
export const submitPageUseCase = async (command) => {
  const { workflow, page } = await findPage(command, { write: true });
  return pageTypeFor(page).submit(command, pageContext(command, workflow));
};
