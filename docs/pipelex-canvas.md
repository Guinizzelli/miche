# Pipelex Canvas

Pipelex support is optional. Mike installations and existing workflows work
without the Pipelex CLI.

To enable the runtime, install a supported Pipelex CLI in the backend runtime
and configure:

```dotenv
PIPELEX_ENABLED=true
PIPELEX_BIN=pipelex
```

`PIPELEX_BIN` may be an executable name available on `PATH` or an absolute path.
Restart the backend after changing these values. Authenticated clients can
check `GET /pipelex/status`; it reports whether the capability is disabled,
ready, or enabled but unavailable. The status check only runs the configured
executable with `--version`, without a shell, and uses a short timeout.
Authenticated clients can validate a MTHDS string with `POST /pipelex/validate`
and a JSON body containing `method`. Validation is limited to 1 MB, runs in a
temporary directory with a 90-second timeout, and removes temporary files and
paths from returned logs.

The user workflow record has an optional, versioned `flow_config` JSON value
for Canvas state. The backend validates its version, step shape, step count,
and serialized size before saving it. Pipelex execution and the Canvas editing
experience are being integrated in follow-on changes; this foundation alone
does not make a saved flow executable.
