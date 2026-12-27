# Apache Fineract: a third system for the explorer

`contract.json` is a part of the OpenAPI contract of Apache Fineract 1.16.1 (https://fineract.apache.org, Apache 2.0): customers, loans and loan products. It is shortened by `ati/system-contract.mjs`, with what differs from the shop at the top: how parts are named, what is closed, how the explorer's own things are known (`made`: the field that holds the number of a new thing), and how its answers are read (`answers`, see `ati/outside-systems.mjs`). `ati/outside-systems.test.mjs` holds the explorer to it.

The example itself, a made-up lender and the scripts that start it on Azure, is in its own repository: https://github.com/MartijnOost/lender-example
