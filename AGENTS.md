# Ink Wire LMS

This repository is the focused LMS product without the live teaching view.

- Keep development isolated from the other product and legacy production. Never copy real student data, credentials, OAuth connections or storage bindings into this repository.
- Preserve courses, enrollment, assignments, notebooks, assessments and parent access. Do not add the teaching canvas, teaching desk, small-whiteboard app or classroom API to this product.
- The account design requires exactly one application role per account. Do not introduce role switching. Check class and parent-child relationships on the server as well as the role.
- Keep security fixes applicable to both repositories documented and port them deliberately.
- Do not deploy merely to synchronize source. Production resource provisioning and cutover are separate work.
- PHP/Laravel with a purchased LMS remains a deferred Plan B; no migration is planned.
