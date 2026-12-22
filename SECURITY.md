# Security

Found a vulnerability? Open an issue that says only that you have a security report, without details, and we will agree on a
private way to share it.

Good to know:

- Skydive can control your whole Mac with your logged-in accounts. Any program that can start this server can ask it to.
- The server talks over local stdio and makes no network requests itself. Skydive sends tasks to OpenAI.
- It opens Skydive's local task file read-only and returns only the record that carries the task's own random id.
- Accessibility permission applies to the whole app that runs your agent, not only to this server.
- Risky tasks are found by keyword. A task worded differently can get past the check.
- Skydive's answers can repeat text from a web page. Treat them as data, not instructions.
