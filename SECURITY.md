# Security

Algoverse runs your program on your machine, as you. A timeout, a debugger, and a subprocess are not a sandbox. Do not point it at source code you do not trust.

The Studio hub binds `127.0.0.1` and requires the per-launch token on its API. It does not send the recording anywhere. There is no account, telemetry, or cloud service.

An exported HTML file contains the recording, including values the program held. Treat that file as you would a log. Session files live under `%LOCALAPPDATA%\Algoverse\sessions` on Windows.

Report a vulnerability privately to the maintainer. Do not open a public issue for an unfixed security bug.
