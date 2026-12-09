export class WorkflowTransition {
  constructor(props) {
    this.targetPosition = props.targetPosition;
    this.checkTasks = props.checkTasks;
    this.action = props.action;
    // Left unset when the definition has none, so a transition without comms
    // is returned by the API exactly as before.
    this.sendComms = props.sendComms;
  }
}
