# Changelog

The notable changes of `@nico.lindenlauf/corollary`, from 0.3.0 on, in the form of
[Keep a Changelog](https://keepachangelog.com/en/2.0.0/). Versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Before 1.0, a breaking change raises the
middle number, so a range like `^0.3.0` never brings you one.

**Breaking:** marks what can keep your app from compiling, or from working as before.

## 0.3.1 - 2026-12-26

### Added

- A table's state now has `tables` and `data`, and a widget's, which had `tables`, has `data` too:
  the tables whose rows its values read, and the pieces of the sheet's own data. Together with
  `tables` and `data` of `SheetState`, they tell whether it still waits for some. Their type is
  `ItemLoads`.

### Changed

- `tables` in a widget's state also names those read only through a filter used in calculations, so
  it can change as a filter does. The widget's `slots` event tells you.

### Fixed

- A value of the `function` kind that failed was given as `ready`, with a record of the failure's
  fields as its value. It is now `failed`, as any other.
- A total could be wrong, e.g. 0, and stay so, where the rows it adds up are filtered in
  calculations by a column that depends on another table's rows: if these were still loading, it was
  calculated as if there were none. It now waits for them.

## 0.3.0 - 2026-12-24

While something is calculated again, or a sheet opens with other params, the page now stays as it
was until the new values are there.

### Added

- `CellState.before`: while a value is calculated again, the one it had last (or that it had none,
  or why it failed). Draw it until the next is there, and changing a setting no longer blanks what
  depends on it.
- `SheetState.data`: whether each piece of a sheet's own data has loaded, or why not, as `tables`
  tells of its rows. Before, a failed load showed nowhere.

### Changed

- **Breaking:** `engine.open` needs two more options: `replaces`, the sheet that the new one is
  opened in place of, or `null`; and `signal`, an `AbortSignal` that gives up opening it and aborts
  what it was loading, or `null`. `useSheet` fills in both itself. But if you type the options you
  give it as `OpenOptions`, make that `Omit<OpenOptions, "replaces" | "signal">`.
- **Breaking:** the type `TableLoad` is now `LoadState`, as `data` uses it too. Rename it where you
  import it.
- **Breaking:** a `sortField` must name one of its slot's `fields`, and in a list one whose `role`
  is `summed`. Otherwise its sheet is refused as it opens. Before, the column wasn't sorted, or
  threw as it was drawn.
- **Breaking:** if a column's `formula` and its `nested` one both read an `input`, it must be the
  same: its initial value, `range` and `takes`. Otherwise its sheet is refused as it opens. Before,
  what was entered into a row with rows under it could be ignored.
- **Breaking:** a value of the `function` kind that holds functions in a `Map` or a `Set` fails, and
  its `message` names it. Hold them in a record or a list. Before, they were shown as an empty
  record.
- **Breaking:** a value that reads a piece of the sheet's own data (`sheetData`) fails if that
  couldn't be loaded (`unavailable`), and its `message` says why. Before, it read none, as it still
  does while the data is loading. If your sheet can do without the data, catch the error in its
  `load`, and give what stands in for it.
- **Breaking:** the failure reason `unavailable` now also covers a table's rows and the sheet's own
  data that couldn't be loaded, not only an observation of a series. If your app has a text of its
  own for this reason, show the failure's `message` instead, where there is one.
- **Breaking:** if two tables each have a column that depends on the other's rows, filters of these
  columns only hide rows. Calculations no longer use them (`canUseInCalculations` is `false`), so a
  total now counts the rows they hide. Before, one such filter was used, and two at once threw.
- `useSheet`, given other params, keeps the sheet it has until the new one has its rows and data.
  The new one then goes on from its values. To show that it is loading, compare the sheet's `params`
  with yours. For another document, give the component another `key`, and it starts afresh.
- `valueMemory` and `largeValueMemory` now limit what a worker keeps of all sheets together. Before,
  each sheet had that much for every set of params it was opened with, so memory grew with each.
- Sorting by text is faster (8,000 names take 9 ms instead of 143), and changing a setting no longer
  takes longer the more changes there were before.

### Fixed

- Rows no longer jump or disappear while the values they are sorted, filtered or made by are
  calculated again.
- A total could leave out rows made by a `rows` column, and stay wrong.
- Rows that a filter had hidden stayed pending once it was cleared or loosened, and what reads them
  failed.
- A row that passes a filter by its average, but not by its own value, stayed pending.
- A column that reads itself of the row above or below kept its old value when calculations were set
  to use its average, or no longer to.
- Averages were wrong for a breakdown's part that is split at some observations only, and missing
  for a list item's number that the newest observation lacks.
- A series' newest observation, loaded before it was complete, stayed that way once a newer one
  came. One that failed to load stayed so until the page was reloaded, even in a new version.
- Auto-hiding hid every column but the name while a table's rows were loading.
- Rows that can't be placed, e.g. two with the same id under the same row, left their table loading
  for good. Its `error` now says why.
- What reads the rows of a table that couldn't be loaded stayed pending for good. It now fails
  (`unavailable`), and its `message` says why.
- In a page that also uses TanStack Query itself, rows and data stopped loading once the browser was
  offline, and didn't go on when it was back.
- Records weren't sorted by a field that isn't a number, e.g. a date.
- Slots with a space in their id: a table wasn't sorted by them as their values arrived, and arrows
  missed them.
- Tables of more than about 130,000 rows could throw.
- An input that only a slot's `nested` formula reads couldn't be entered.
- A value that is `NaN` made React give up ("Maximum update depth exceeded").
- An error thrown by one of your listeners kept the others from being told. It is now reported as
  any uncaught error is.
- Where a formula breaks, the failure's `message` now names the value it is of.
- Arrows stayed where they were when something above them grew, e.g. as rows opened.
- A time limit of `Infinity` failed every value. It is now no limit.
- `useSheet` threw when its params were `undefined`.
- `useInView` kept a widget as in view that had come into it and left at once.
- `FROM_ZERO` left 0 off the axis when every amount was negative.
- A `Date` or a `Map` beside a function in a value was shown as an empty record.
