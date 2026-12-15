# `src/types/writingSystem.ts`

- The items in `uiWritingSystems` should match `localization-ui-badge` in `README.md`.
- Each non-English item in `uiWritingSystems` should have a `dayjs` locale import in
  `src/components/App/DatePickersLocalizationProvider.tsx` and a case in `getLocalization` in
  `src/goals/ReviewEntries/ReviewEntriesTable/index.tsx`.
- The items in `semDomWritingSystems` should match `localization-sd-badge` in `README.md`.
