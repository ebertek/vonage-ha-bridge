const PROVIDER_ID = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/iu;

export function isProviderId(value) {
  return typeof value === "string" && PROVIDER_ID.test(value);
}

export function dispatchReceipt(channel, status, fields = {}) {
  return { version: 1, channel, status, ...fields };
}

export function outboundFailure(channel, error) {
  if (error.code === "INVALID_PROVIDER_RESPONSE") {
    return {
      status: 502,
      body: {
        error: "Vonage response did not confirm acceptance",
        dispatch: dispatchReceipt(channel, "ambiguous", {
          reason: "malformed_provider_response",
        }),
      },
    };
  }

  const providerStatus = error.response?.status;
  const rejected =
    providerStatus >= 400 && providerStatus < 500 && providerStatus !== 408;
  const timeout =
    error.code === "ECONNABORTED" ||
    error.code === "ETIMEDOUT" ||
    providerStatus === 408;
  const reason = rejected
    ? ({
        401: "provider_authentication",
        403: "provider_authorization",
        429: "provider_rate_limit",
      }[providerStatus] ?? "provider_rejected")
    : timeout
      ? "provider_timeout"
      : "provider_error";

  return {
    status: rejected ? 400 : 502,
    body: {
      error: rejected
        ? "Vonage rejected the request"
        : "Vonage API request failed",
      dispatch: dispatchReceipt(channel, rejected ? "rejected" : "ambiguous", {
        reason,
      }),
    },
  };
}

export function invalidProviderResponse() {
  const error = new Error("Missing or invalid Vonage dispatch identifier");
  error.code = "INVALID_PROVIDER_RESPONSE";
  return error;
}
