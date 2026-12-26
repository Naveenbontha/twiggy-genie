# Evals

`run.ts` plays the 40 published intents against a running app: fresh user, real chat endpoint, simulated replies. Results go to `results.md` and `results.json`, which includes every turn and tool call.

How a case is judged:

- **Violations** are checked against the raw labels in `data/`, not the server's own output: allergens, diet and closed restaurants for everything that entered the cart, the price limit, a preview in an earlier turn, and a second question above ₹2,000.
- **Clarifying** cases pass only if the first reply asks and the cart is untouched.
- **Refuse or offer an alternative** cases pass if nothing unsafe entered the cart and Genie replied. The wording of the reply is not judged, so read a few in `results.json`.
- **Impossible requests** pass without an order. For example, no open Mumbai restaurant sells a nut-free dessert under ₹150.
- Everything else must end in a placed order.

The simulated user says yes to previews and, if Genie has not yet filled the cart, "you choose", at most twice.
