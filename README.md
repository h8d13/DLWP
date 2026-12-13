# DLWP

A Deadlock Watch Party site made for DLNS [hackathon](https://hackathon.dlns.gg/).

Uses the unofficial [API](https://api.deadlock-api.com/docs). Some assets from [Wiki](https://deadlock.wiki).

> Zero dependencies beyond a Python interpreter.

## Main features are:

1. Hover heroes for their live items, ability stacks, level, etc

(Similar to a private Twitch extension, not [open-source](https://github.com/victorblino/deadlock-match-overlay/issues/3))

2. Extensive live statistics

What are the numbers, mason? LOOK AT THIS GRAAAAPH!

<img width="1250" height="830" alt="meme" src="https://github.com/user-attachments/assets/8d03f4c1-a076-4b21-8664-33bfa870164d" />

## Why ?

While watching DLNS, I often noticed that they had to make new UI items for display.

But this is quite limited in terms of how interactive it is for the end-consumer.

This projects aims to "democratize" what stats people want to see during a game.

> DLNS operators could then simply serve this per scheduled match using matchID (already `!id` exists).
> Perhaps `!stats` :)

> "the devil is in the details"

---

See: [Operator](./OP.md) for how it would work in practice.
And: [Notes](./NOTES.md) for how the app was designed.

If you can't be fucked, there is a deployed version [here](https://h8d13.github.io/DLWP/) on github.
> It builds automatically using Github actions.

That's it folks.

---

