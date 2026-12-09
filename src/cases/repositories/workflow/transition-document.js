import { ActionDocument } from "./action-document.js";

export class TransitionDocument {
  constructor(props) {
    this.targetPosition = props.targetPosition.toString();
    this.checkTasks = props.checkTasks;
    this.action = props.action ? new ActionDocument(props.action) : null;

    // Stored only when there is something to send, so other transitions are stored as before.
    if (props.sendComms?.length > 0) {
      this.sendComms = [...props.sendComms];
    }
  }
}
