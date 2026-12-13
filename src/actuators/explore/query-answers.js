import Boom from "@hapi/boom";

const BAD_REQUEST = 400;
const TOO_MANY_REQUESTS = 429;

// An answer to what was asked, logged as one, never as a failure.
const answerWith = (statusCode, payload, message = payload.reason) => {
  const error = new Boom.Boom(message, {
    statusCode,
    data: { logLevel: "info" },
  });

  error.output.payload = { statusCode, ...payload };

  return error;
};

// How Caseworking answers an Explore read it refused, before reading
// anything: the refusal's code alone, never a value of the request. Logged
// as the code, as one info line.
export const queryRefused = (code) =>
  answerWith(
    BAD_REQUEST,
    { reason: "EXPLORE_QUERY_REFUSED", refusal: code },
    `EXPLORE_QUERY_REFUSED ${code}`,
  );

export const queryBusy = () =>
  answerWith(TOO_MANY_REQUESTS, { reason: "EXPLORE_QUERY_BUSY" });
