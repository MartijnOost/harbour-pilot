# Working on harbour-pilot

Rules learned from mistakes made here. Each one cost a fix; follow them before opening a pull request.

## Tests
- A test must not depend on today's date. Pass a fixed `now` to everything that keeps or expires something, also to a second instance made inside the same test.
- A test must not depend on code that the agents themselves change (the shop front, the shop's data). Take what it needs from the file as it is (see `FIND` in `ati/change-request.test.mjs`), or check only what stays true.
- A check that guards real files is tested against every real file it guards, not only against chosen examples (`ati/allowed.test.mjs`). A name such as `[...category]` must not look like a step up out of a folder.
- Before opening a pull request: update from `main` and run the whole suite there (`node --test ati/*.test.mjs` and `python3 lambdas/harbour-ticket-relay/test_index.py`). A branch that passed yesterday can fail on today's `main`.

## Side effects
- Starting a job, sending a mail, writing a ticket or a comment happens once per item. Store that it was done before or as it is done, and check that on every later run: retries and restarts look again, they do not act again.
- Every ticket and every comment counts against the ticket relay's daily limit (`PER_DAY`). Retries and comments add up; size the limit for real use and keep comments to what a team needs.

## Files and uploads
- Binary files (pictures, icons, zips) never go through the AWS connector of a Claude session: it passes text only and garbles every other byte. The site is published by its own GitHub job; the relay's code is uploaded as a plain-text zip (see `lambdas/README.md`).
- After any upload, read the result back and compare it with what was sent.

## After a merge
- Check the real result end to end, not only the stand-ins: the deploy, the trail, the ticket on the board, the draft pull request and its link. The tests use stand-ins for the model, the board and GitHub; only a real request shows what they do.

## Words
- Text for people (tickets, mails, pages) says what is asked in plain words, links are real links, and a title is cut at a word, never inside one.
