# Services

One file per service of Harbour's backend that a guest can wrap in the workshop.

A file says what the service is about, in plain words, and holds what was prepared for the hour:

- `found_how`: when and where the findings were tried.
- `choices`: the business choices the service leaves open. Each has what was tried and what happened (step 3 of the workshop), a question, one line on what happens today, and two answers (step 4). Both answers can be defended. Each answer carries the rule it stands for.

A finding goes in only after it was tried on a shop with the same software and the same starting data as a guest copy. What a guest decides is not kept here: it stays in the guest copy.

- `catalogue-stock.json`: Catalogue and stock. Five choices, tried on 17 December 2026.

The guest clicks through the workshop on a page of the guest copy itself: https://ati.guest.harbour.transformaitive.nl/ati/workshop. The page names no service; everything about the service comes from its file.
