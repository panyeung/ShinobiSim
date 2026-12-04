# M3 browser playtest

## Recorded run

- Entry: normal application entry (`src/app/main.ts`), built Vite preview.
- Tested source commit: `6956636` (`panyeung/m3-worker-service-integration`); production output: repository `dist/`.
- Browser: Google Chrome 158.0.8127.107, driven through Playwright in headless mode with WebGL2 enabled.
- Seed: `director-m3-browser-playtest`.
- World: `world_8aac0449f3b0`.
- Controlled character: `character_2497381fcb0c`.
- Result: revision 6, Year 1 Month 5, no active contracts or escrow balance, and treasury plus escrow currency remained 144.
- The first advance changed S6 food from 18 to 16: monthly production/consumption netted -3 and the NPC delivery added 1. By month 4, S6 food was 7 after three further months at the approved -3 net rate.
- The travel route completed and settled; the delivery contract completed during its acceptance month. A recipient attempting to accept its own issued contract was disabled with the self-acceptance reason.
- Returning to M2 and opening the same M3 world again restored the saved revision and balances.
- This first automated browser playthrough verified the permit-aware UI and issuer self-acceptance denial. A supplemental browser run below exercised unauthorized-account rejection. These are automated browser checks, not director or human acceptance; no manual GUI takeover was performed.

- Supplemental authority probe: world `world_94eed1676dc8`, controlled actor `character_5aaf90117710`; only S1 accounts appeared in both issuer and debit-source selectors. A DOM-injected S2 account reached the engine and was rejected with `OFFICE_PERMISSION_DENIED`; revision remained 0, contracts stayed empty and account balances were unchanged. Chrome had WebGL2 enabled and reported no page or console errors. This is automated browser evidence, not human/director acceptance.

### Supplemental authorization tamper check

1. Start the production preview in a fresh storage partition and create an M3 world with seed `director-m3-permission-focus-check`.
2. In the M3 contract form, choose **Reach a province**, target P8, deadline `12`, and reward quantity `1`.
3. Open Chrome DevTools Console and run this after setting the form fields:

   ```js
   const issuer = document.querySelector('[data-testid="m3-contract-issuer"]');
   issuer.add(new Option('tampered S2 account', 'account_1ff699ae1717'));
   issuer.value = 'account_1ff699ae1717';
   document.querySelector('[data-testid="m3-contract-submit"]').click();
   ```

4. Expect `OFFICE_PERMISSION_DENIED`; revision remains `0`, no contract appears, and all settlement balances remain unchanged. The account ID is deterministic for this seed. The normal issuer and debit-source selectors should list only S1 accounts.

## Screenshots

1. [M3 world created](01-m3-created.png)
2. [Open offers and permission state](02-m3-open-offers-permissions.png)
3. [NPC delivery and travel started](03-m3-npc-delivery-and-travel-start.png)
4. [Travel settled and resources updated](04-m3-travel-settled-resources.png)
5. [World reopened from storage](05-m3-reopened.png)
6. [Unauthorized issuer account rejected](06-m3-unauthorized-account-rejected.png)

The M2 diagnostic panel remains visible above the M3 view while M3 is open and shows its unloaded state. The M3 view, map canvas and accessible map list below it are the active playtest surface.

## Reproduce

From the repository root:

```powershell
npm ci
npm run build
npm run preview -- --host 127.0.0.1
```

Open the printed local preview URL in desktop Chromium with a fresh browser storage partition. Then:

1. Select **Create M3 world** and use seed `director-m3-browser-playtest`.
2. Confirm the world summary shows the S1 controlled character, six offices and settlement accounts, and the map canvas plus accessible province list.
3. In **Create contract**, create a travel offer to P8 with a 12-month deadline and reward 1 currency. Confirm its issuer cannot accept their own offer and the UI explains why.
4. Create a delivery offer for 1 food to S6 with a 12-month deadline and reward 1 currency.
5. Advance one month. Confirm the NPC accepts and settles the delivery during that month, the travel offer is accepted by an NPC, and S6 food changes from 18 to 16.
6. Advance through travel arrival. Confirm the route reaches P8, both contracts settle, active contracts and escrow return to zero, and total currency remains 144.
7. Return to M2, use **Open M3 world** with the displayed world ID, and confirm the revision and balances match the saved world.

For an automated rerun, install the repository's existing `playwright-core` development dependency and use the built-in Chrome executable. Capture full-page screenshots after creation, after the first advance, after travel settlement, and after reopen. This run checked Chromium page/console errors and WebGL2; keyboard-only interaction, mobile layouts, other browsers, and a human acceptance session were not exercised.
