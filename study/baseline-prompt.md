# Baseline prompt

Replace the two parts in capitals. Use the same model and settings for all ten answers, run each once, and write down the model's name with the results.

```text
A buyer asked a business owner in Harare, Zimbabwe for a price. Turn the owner's answer into a quote.

The job: JOB
The owner's answer: "FIRST ANSWER"

Reply with JSON only, with these fields:

- amount: the price as a number, or null
- currency: "USD", "ZWG" (ZiG) or null
- basis: "item", "metre", "square_metre", "job" or null
- materials: "included", "extra", "not_needed" or null
- fitting: "included", "extra", "not_needed" or null
- transport: "included", "extra", "not_needed" or null
- valid_until: a date as YYYY-MM-DD, or null

Use only what the owner said. If the owner did not say something, use null. Do not guess.
```
