/**
 * The checkout page. Both versions of the shop look and behave the same to the
 * user. The only difference is whether a retry carries the same idempotency key.
 */
export function checkoutPage(options: { sendIdempotencyKey: boolean; timeoutMs: number }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Demo shop checkout</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; background: #f6f4ef; color: #222; margin: 0; }
  main { max-width: 380px; margin: 40px auto; padding: 24px; background: #fff; border: 1px solid #ddd8cc; border-radius: 10px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  label { display: block; margin-top: 14px; font-weight: 600; }
  input { width: 100%; box-sizing: border-box; padding: 10px; font: inherit; border: 1px solid #aaa; border-radius: 6px; }
  button { width: 100%; margin-top: 20px; padding: 12px; font: inherit; font-weight: 600; color: #fff; background: #8a3b12; border: 0; border-radius: 6px; cursor: pointer; }
  button:disabled { opacity: .55; cursor: wait; }
  #status { min-height: 24px; margin: 14px 0 0; }
  #status[data-state=error] { color: #b00020; }
  #status[data-state=success] { color: #14692f; }
</style>
</head>
<body>
<main>
  <h1>Masala chai kit</h1>
  <div>Rs. 499, quantity 1</div>
  <form id="checkout">
    <label for="name">Name</label>
    <input id="name" name="name" required autocomplete="off">
    <label for="address">Address</label>
    <input id="address" name="address" required autocomplete="off">
    <button id="pay" type="submit">Place order</button>
  </form>
  <p id="status" role="status" data-state="idle"></p>
</main>
<script>
  const SEND_KEY = ${options.sendIdempotencyKey};
  const TIMEOUT_MS = ${options.timeoutMs};
  const form = document.getElementById('checkout');
  const button = document.getElementById('pay');
  const status = document.getElementById('status');

  // One key per purchase, not per tap: every retry of this order reuses it.
  let purchaseKey = crypto.randomUUID();

  function show(state, text) {
    status.dataset.state = state;
    status.textContent = text;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    button.disabled = true;
    show('sending', 'Placing your order...');
    try {
      const headers = { 'content-type': 'application/json' };
      if (SEND_KEY) headers['idempotency-key'] = purchaseKey;
      const response = await fetch('/api/orders', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: form.name.value, address: form.address.value }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const order = await response.json();
      show('success', 'Order #' + order.id + ' placed.');
      purchaseKey = crypto.randomUUID();
    } catch {
      show('error', 'Order failed. Please try again.');
      button.textContent = 'Try again';
    } finally {
      button.disabled = false;
    }
  });
</script>
</body>
</html>`;
}
