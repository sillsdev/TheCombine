import {
  act,
  fireEvent,
  render,
  screen,
  waitForElementToBeRemoved,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import configureMockStore from "redux-mock-store";

import { Permission } from "api/models";
import { defaultState } from "components/Project/ProjectReduxTypes";
import { defaultState as defaultPronunciationsState } from "components/Pronunciations/Redux/PronunciationsReduxTypes";
import ReviewEntriesTable, {
  ColumnHeaderTextId,
  ColumnId,
} from "goals/ReviewEntries/ReviewEntriesTable";
import {
  mockWords,
  sortOrder,
  verns,
} from "goals/ReviewEntries/ReviewEntriesTable/tests/WordsMock";
import { type StoreState } from "rootRedux/types";

// Intercept i18n to set the resolvedLanguage for localization testing.
jest.mock("react-i18next", () => ({
  ...jest.requireActual("react-i18next"),
  useTranslation: () => mockUseTranslation(),
}));
const mockUseTranslation = jest.fn();
const setMockUseTranslation = (resolvedLanguage: string): void => {
  mockUseTranslation.mockReturnValue({
    i18n: { resolvedLanguage },
    t: (str: string) => str,
  });
};

jest.mock("backend", () => ({
  deleteFrontierWord: (wordId: string) => mockDeleteFrontierWord(wordId),
  getAllSpeakers: () => Promise.resolve([]),
  getCurrentPermissions: (...args: any[]) => mockGetCurrentPermissions(...args),
  getFrontierWords: (...args: any[]) => mockGetFrontierWords(...args),
  getWord: (wordId: string) => mockGetWord(wordId),
  updateWord: (word: { id: string }) => mockUpdateWord(word),
}));
jest.mock("components/Pronunciations/PronunciationsBackend");
jest.mock("goals/Redux/GoalActions", () => ({
  asyncUpdateEntry: (oldId: string, newId?: string) =>
    mockAsyncUpdateEntry(oldId, newId),
}));
jest.mock("i18n", () => ({}));
jest.mock("rootRedux/hooks", () => ({
  ...jest.requireActual("rootRedux/hooks"),
  useAppDispatch: () => jest.fn(),
}));

const mockAsyncUpdateEntry = jest.fn();
const mockDeleteFrontierWord = jest.fn();
const mockGetCurrentPermissions = jest.fn();
const mockGetFrontierWords = jest.fn();
const mockGetWord = jest.fn();
const mockUpdateWord = jest.fn();

const mockState = (
  definitionsEnabled = false,
  grammaticalInfoEnabled = false
): Partial<StoreState> => ({
  currentProjectState: {
    ...defaultState,
    project: {
      ...defaultState.project,
      id: "mock-project-id",
      definitionsEnabled,
      grammaticalInfoEnabled,
    },
  },
  pronunciationsState: defaultPronunciationsState,
});

const renderReviewEntriesTable = async (
  definitionsEnabled = false,
  grammaticalInfoEnabled = false,
  i18nLang = ""
): Promise<void> => {
  setMockUseTranslation(i18nLang);
  const mockStore = configureMockStore()(
    mockState(definitionsEnabled, grammaticalInfoEnabled)
  );
  await act(async () => {
    render(
      <Provider store={mockStore}>
        <ReviewEntriesTable disableVirtualization />
      </Provider>
    );
  });
};

function setMockFunctions(): void {
  mockDeleteFrontierWord.mockResolvedValue(undefined);
  mockGetCurrentPermissions.mockResolvedValue([
    Permission.MergeAndReviewEntries,
  ]);
  mockGetFrontierWords.mockResolvedValue(mockWords());
  mockGetWord.mockImplementation((wordId: string) => {
    const oldWord = mockWords().find((w) => wordId.startsWith(w.id));
    return Promise.resolve(oldWord ? { ...oldWord, id: wordId } : undefined);
  });
  mockUpdateWord.mockImplementation((word: { id: string }) =>
    Promise.resolve({ ...word, id: `${word.id}++` })
  );
}

beforeEach(() => {
  setMockFunctions();
});

describe("ReviewEntriesTable", () => {
  test("initial render fetches frontier and loads data", async () => {
    await renderReviewEntriesTable();
    expect(mockGetFrontierWords).toHaveBeenCalled();
    const rowCount = mockWords().length + 1; // +1 for header row
    expect(screen.getAllByRole("row")).toHaveLength(rowCount);
  });

  test("flag-remove updates the entry", async () => {
    await renderReviewEntriesTable();
    expect(screen.getByText(verns[0])).toBeTruthy();

    // Verify the top entry has a flag to remove.
    const startingFlag = mockWords()[0].flag;
    expect(startingFlag.active && startingFlag.text).toBeTruthy();
    expect(screen.getByLabelText(startingFlag.text)).toBeTruthy();

    // Click the flag button to open the dialog.
    await userEvent.click(screen.getByTestId("row-0-flag"));

    // Verify no updates have been made yet.
    expect(mockUpdateWord).not.toHaveBeenCalled();
    expect(mockAsyncUpdateEntry).not.toHaveBeenCalled();

    // Click the dialog button to remove the flag.
    await userEvent.click(screen.getByTestId("flag-remove"));

    // Verify the entry was updated.
    expect(mockUpdateWord).toHaveBeenCalledWith(
      expect.objectContaining({ flag: { active: false, text: "" }, id: "0" })
    );
    expect(mockAsyncUpdateEntry).toHaveBeenCalledWith("0", "0++");
  });

  test("delete-confirm deletes entry", async () => {
    await renderReviewEntriesTable();
    const initialRowCount = screen.getAllByRole("row").length;
    expect(screen.getByText(verns[0])).toBeTruthy();

    // Click the delete button to open the dialog.
    await userEvent.click(screen.getByTestId("row-0-delete"));

    // Verify no updates have been made yet.
    expect(mockDeleteFrontierWord).not.toHaveBeenCalled();
    expect(mockAsyncUpdateEntry).not.toHaveBeenCalled();

    // Click the dialog button to confirm deletion.
    await userEvent.click(screen.getByTestId("delete-confirm"));
    await waitForElementToBeRemoved(() => screen.queryByRole("dialog"));

    // Verify the entry was deleted.
    expect(mockDeleteFrontierWord).toHaveBeenCalledWith("0");
    expect(mockAsyncUpdateEntry).toHaveBeenCalledWith("0", undefined);
    expect(screen.queryByText(verns[0])).toBeNull();
    expect(screen.getAllByRole("row")).toHaveLength(initialRowCount - 1);
  });

  describe("arrow keys", () => {
    test("work in the edit dialog text fields", async () => {
      await renderReviewEntriesTable();
      await userEvent.click(screen.getByTestId("row-0-edit"));
      const dialog = screen.getByRole("dialog");
      const textField = within(dialog).getAllByRole("textbox")[0];

      // fireEvent returns false if the event's default was prevented.
      expect(fireEvent.keyDown(textField, { key: "ArrowLeft" })).toBe(true);
      expect(fireEvent.keyDown(textField, { key: "ArrowRight" })).toBe(true);
    });

    // The semantic domain tree navigates with a window keydown listener.
    test("from the edit dialog reach window listeners", async () => {
      await renderReviewEntriesTable();
      await userEvent.click(screen.getByTestId("row-0-edit"));
      const dialog = screen.getByRole("dialog");

      const listener = jest.fn();
      window.addEventListener("keydown", listener);
      fireEvent.keyDown(dialog, { key: "ArrowRight" });
      window.removeEventListener("keydown", listener);

      expect(listener).toHaveBeenCalledTimes(1);
    });
  });

  describe("table sort", () => {
    beforeEach(async () => {
      await renderReviewEntriesTable(true, true);
    });

    /** Checks if the WordsMock.tsx words have been sorted by the given column. */
    const checkRowOrder = (col: number, dir: "asc" | "desc"): void => {
      // Use distinct mock verns to determine sorted order.
      const sorted = screen
        .getAllByRole("row")
        .slice(1)
        .map((r) => verns.findIndex((v) => within(r).queryByText(v)));

      // Verify the order is right.
      const order = [...sortOrder[col]];
      if (dir === "desc") {
        order.reverse();
      }
      expect(sorted).toEqual(order);
    };

    /** The accessor columns in default order. */
    const cols = [
      "Vernacular",
      "Senses",
      "Definitions",
      "Glosses",
      "PartOfSpeech",
      "Domains",
      "Pronunciations",
      "Note",
      "Flag",
    ];

    cols.forEach((col, i) => {
      test(`sorting by ${col} column`, async () => {
        // The icon changes when clicked, so use the surrounding span.
        const button = screen.getAllByTestId("SyncAltIcon")[i].closest("span");

        await userEvent.click(button!);
        checkRowOrder(i, "asc");

        await userEvent.click(button!);
        checkRowOrder(i, "desc");
      });
    });
  });

  describe("definitionsEnabled & grammaticalInfoEnabled", () => {
    const defTextId = ColumnHeaderTextId[ColumnId.Definitions];
    const posTextId = ColumnHeaderTextId[ColumnId.PartOfSpeech];

    test("show definitions when definitionsEnabled is true", async () => {
      await renderReviewEntriesTable(true, false);
      expect(screen.queryByText(defTextId)).toBeTruthy();
      expect(screen.queryByText(posTextId)).toBeNull();
    });

    test("show part of speech when grammaticalInfoEnabled is true", async () => {
      await renderReviewEntriesTable(false, true);
      expect(screen.queryByText(defTextId)).toBeNull();
      expect(screen.queryByText(posTextId)).toBeTruthy();
    });
  });

  describe("hasFullPermission", () => {
    test("shows Edit and Delete buttons when permission granted", async () => {
      await renderReviewEntriesTable();
      expect(screen.queryByTestId("row-0-edit")).toBeTruthy();
      expect(screen.queryByTestId("row-0-delete")).toBeTruthy();
    });

    test("hides Edit and Delete buttons when permission missing", async () => {
      mockGetCurrentPermissions.mockResolvedValue([]);
      await renderReviewEntriesTable();
      expect(screen.queryByTestId("row-0-edit")).toBeNull();
      expect(screen.queryByTestId("row-0-delete")).toBeNull();
    });
  });

  describe("localization", () => {
    /** A hover-text phrase from MRT's localization. */
    const localizedText = {
      ar: "إظهار / إخفاء الأعمدة",
      en: "Show/Hide columns",
      es: "Mostrar/ocultar columnas",
      fr: "Afficher/Masquer les colonnes",
      id: "Tampilkan/Sembunyikan kolom",
      pt: "Mostrar/Ocultar colunas",
      zh: "显示/隐藏 列",
    };

    test("defaults to en", async () => {
      await renderReviewEntriesTable();
      screen.getByLabelText(localizedText["en"]); // throws if none
    });

    Object.entries(localizedText).forEach(([lang, text]) => {
      test(lang, async () => {
        await renderReviewEntriesTable(false, false, lang);
        screen.getByLabelText(text); // throws if none
      });
    });
  });
});
