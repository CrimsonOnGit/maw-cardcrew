# Sample: a unit converter

The tests build this small project with chats that only follow the texts.

- `start/`: the project as it is before the first card
- `plan.json`: 12 cards in 4 features
- `files/<card>/`: what a chat writes for this card
- C10 cannot be done: it asks for the exchange rates of today without a connection. The chat gives it back with the reason in `files/C10/giveback.md`
- `replan.json`: the plan that takes over C10 with C13
