# Connect a site to Dialtone

Your site's agents can look up the businesses on Dialtone, and ask an owner for a price. Dialtone rings the owner, settles what the price means, reads it back, and returns it only after a yes.

Your site must already be an agentic website built with the `agentify-website` skill. In the examples, `https://dialtone.example` stands for Dialtone's address.

## 1. Look up businesses

Any site can do this. Nobody has to add you to a list.

In your network's `.hocon`:

```hocon
"link_labels": { "https://dialtone.example/dialtone": "Dialtone" }
```

In your front agent, add the network to `tools`:

```hocon
"tools": ["website_your_read_action", "https://dialtone.example/dialtone"]
```

In `agent-manifest.json`, add `"https://dialtone.example"` to `allowed_peers`. Then run the official build again.

## 2. Ask an owner for a price

A phone will ring, so Dialtone names each site that may do this. Ask us to add your exact address. Then let your front agent carry the ticket:

```hocon
"allow": {
    "from_downstream": { "sly_data": ["dialtone_ticket"] },
    "to_downstream":   { "sly_data": ["dialtone_ticket"] },
    "to_upstream":     { "sly_data": ["dialtone_ticket"] }
}
```

When your agent asks for a price, Dialtone's own window opens. It shows the visitor who will be rung and the exact question. The phone rings only if the visitor clicks **Ring the owner** there. Neither your site nor an agent can click it for them.

Your agent gets a reply at once. The price comes later, because a call takes a minute or two.

## 3. Show the quote

The ticket is private data. No AI model sees it. Your page reads it from the engine as `engine.slyData.dialtone_ticket`, in the form `ID.secret`. Ask for its state every three seconds:

```js
const [id, secret] = engine.slyData.dialtone_ticket.split(".");
const response = await fetch(`https://dialtone.example/api/tickets/${id}`, {
  headers: { authorization: `Bearer ${secret}` },
});
const ticket = await response.json();
```

Keep the secret out of web addresses, logs and chat.

| `state` | Meaning |
| --- | --- |
| `requested`, `placing`, `ringing`, `talking`, `awaiting_yes` | The call is going. There is no price yet |
| `clear` | The owner confirmed the quote in `quote` |
| `no_answer` | No pick-up, a busy line, or not a good time |
| `no_price` | The owner could not give one firm price |
| `unknown` | The call ended before a yes. We do not know why, and we do not ring again |
| `expired`, `withdrawn`, `replaced`, `cancelled` | The quote no longer counts |

Stop asking when `open` is `false`.

## Rules for showing a quote

- Show a price only when `state` is `clear`.
- `subtotalMinor` is in cents. Call it a **subtotal** when `totalStatus` is `incomplete`, and list what is extra or not confirmed. `rows` has the wording ready.
- Never add US dollars and ZiG together.
- When `simulated` is `true`, say so next to the price.

`apps/homefix` in this repository is a complete working example, including a button that opens the same window without an AI key.
