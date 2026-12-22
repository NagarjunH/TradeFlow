# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `oxlint-tsgolint` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
## Vantage funding sync (extension 1.3.0)

1. For cloud sync, run [the funding migration](supabase/migrations/20261223_vantage_funding.sql) in the Supabase SQL editor for the project used by the extension. This adds nullable profile fields under the existing profile access policies. It does not modify historical trades or initial capital.
   Without the migration, the extension saves funding locally and shares it with the matching signed-in TradeFlow account in this browser. Sync again after applying the migration.
2. In Chrome, load or reload the unpacked `extension` directory and refresh the Vantage and TradeFlow tabs. Connect the extension to the same TradeFlow account. Enable **Auto-Sync Account Balance**.
3. In Vantage Web-Trade, open **Funding History**, select **All Types**, choose the desired period and press **Search**. Keep the totals visible. The extension watches for changes and polls every 15 seconds. Click **Sync Funding History** in the extension to save immediately without updating your live balance or importing trades.
4. Check the dates and amounts on the dashboard. For lifetime funding choose the entire account history, including the first deposit. Refresh TradeFlow if realtime updates are unavailable.

The extension reads the English Vantage summary and DD/MM/YYYY date range. It saves one pair of gross totals per TradeFlow profile plus a preview of up to 200 rendered deposit and withdrawal rows in broker time. Comments are excluded. Preview rows never contribute to totals. Changing the range replaces that snapshot, including for overlapping periods. It does not maintain a transaction ledger or combine multiple broker accounts. Avoid using multiple Vantage accounts with one TradeFlow profile.

Net invested is deposits minus withdrawals, including zero or negative results. Repeating a sync never adds the totals to the previous result. Trading P&L is the sum of recorded closed trades. Current balance comes from the broker when available. The editable chart baseline remains separate and may need correction if an older extension saved an incorrect value. It is not inferred from partial funding history.
