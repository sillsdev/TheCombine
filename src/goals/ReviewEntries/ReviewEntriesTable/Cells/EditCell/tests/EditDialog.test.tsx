import "@testing-library/jest-dom";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import configureMockStore from "redux-mock-store";

import { type Word } from "api/models";
import { type CurrentProjectState } from "components/Project/ProjectReduxTypes";
import EditDialog, {
  EditDialogId,
  EditDialogTextId,
} from "goals/ReviewEntries/ReviewEntriesTable/Cells/EditCell/EditDialog";
import { newProject } from "types/project";
import { newSense, newWord } from "types/word";
import { defaultWritingSystem } from "types/writingSystem";

jest.mock("backend", () => ({
  deleteAudio: jest.fn(),
  updateWord: (word: Word) => mockUpdateWord(word),
}));
jest.mock("components/Pronunciations/AudioRecorder");
jest.mock(
  "goals/ReviewEntries/ReviewEntriesTable/Cells/EditCell/EditSensesCardContent",
  () => ({
    __esModule: true,
    default: ({ showSenses }: { showSenses: boolean }) => (
      <div data-testid={showSenses ? mockSenseStackId : mockSenseSummaryId} />
    ),
  })
);
jest.mock("i18n", () => ({})); // else `thrown: "Error: AggregateError`

const mockClose = jest.fn();
const mockConfirm = jest.fn();
const mockUpdateWord = jest.fn();

const mockSenseStackId = "stack-o-senses";
const mockSenseSummaryId = "summary-o-senses";

/** Returns minimalist multi-sense word. */
const mockWord = (): Word => ({
  ...newWord("vernacular"),
  senses: [newSense("gloss1"), newSense("gloss2")],
});

const currentProjectState: Partial<CurrentProjectState> = {
  project: {
    ...newProject(),
    analysisWritingSystems: [defaultWritingSystem],
    definitionsEnabled: true,
    grammaticalInfoEnabled: true,
    vernacularWritingSystem: defaultWritingSystem,
  },
};
const mockStore = configureMockStore()({ currentProjectState });

const renderEditDialog = async (): Promise<void> =>
  await act(async () => {
    render(
      <Provider store={mockStore}>
        <EditDialog close={mockClose} confirm={mockConfirm} word={mockWord()} />
      </Provider>
    );
  });

const getRegionField = (titleId: EditDialogTextId): HTMLElement => {
  const region = screen
    .getByText(titleId)
    .closest('[role="region"]') as HTMLElement;
  return within(region).getByRole("textbox");
};

beforeEach(async () => {
  mockUpdateWord.mockImplementation((w: Word) =>
    Promise.resolve({ ...w, id: `${w.id}++` })
  );
  await renderEditDialog();
});

describe("EditDialog", () => {
  describe("cancel and save buttons", () => {
    test("cancel button closes if no changes", async () => {
      // Click the cancel button
      await userEvent.click(screen.getByTestId(EditDialogId.ButtonCancel));

      // Ensure a close without saving
      expect(mockClose).toHaveBeenCalledTimes(1);
      expect(mockConfirm).not.toHaveBeenCalled();
      expect(mockUpdateWord).not.toHaveBeenCalled();
    });

    test("cancel button opens dialog if changes", async () => {
      // Make a change
      const noteField = getRegionField(EditDialogTextId.CardNote);
      await userEvent.type(noteField, "New note!");

      // Click the cancel button and cancel the cancel
      await userEvent.click(screen.getByTestId(EditDialogId.ButtonCancel));
      await userEvent.click(
        screen.getByTestId(EditDialogId.ButtonCancelDialogCancel)
      );

      // Ensure nothing happened
      expect(mockClose).not.toHaveBeenCalled();
      expect(mockConfirm).not.toHaveBeenCalled();
      expect(mockUpdateWord).not.toHaveBeenCalled();

      // Click the cancel button and confirm the cancel
      await userEvent.click(screen.getByTestId(EditDialogId.ButtonCancel));
      await userEvent.click(
        screen.getByTestId(EditDialogId.ButtonCancelDialogConfirm)
      );

      // Ensure a close without saving
      expect(mockClose).toHaveBeenCalledTimes(1);
      expect(mockConfirm).not.toHaveBeenCalled();
      expect(mockUpdateWord).not.toHaveBeenCalled();
    });

    test("save button closes if no changes", async () => {
      // Click the save button
      await userEvent.click(screen.getByTestId(EditDialogId.ButtonSave));

      // Ensure a close without saving
      expect(mockClose).toHaveBeenCalledTimes(1);
      expect(mockConfirm).not.toHaveBeenCalled();
      expect(mockUpdateWord).not.toHaveBeenCalled();
    });

    test("save button saves changes and closes", async () => {
      // Make a change
      const flagField = getRegionField(EditDialogTextId.CardFlag);
      const newFlagText = "New flag!";
      await userEvent.type(flagField, newFlagText);

      // Click the save button
      await userEvent.click(screen.getByTestId(EditDialogId.ButtonSave));

      // Ensure save and close occurred, with dispatch up update goal
      expect(mockClose).toHaveBeenCalledTimes(1);
      expect(mockConfirm).toHaveBeenCalledTimes(1);
      expect(mockUpdateWord).toHaveBeenCalledTimes(1);
      const updatedWord: Word = mockUpdateWord.mock.calls[0][0];
      expect(updatedWord.flag.text).toEqual(newFlagText);
    });

    test("save and cancel buttons are disabled while saving", async () => {
      // Hold the backend update until released
      let releaseUpdate: () => void = () => {};
      mockUpdateWord.mockImplementation(
        (w: Word) =>
          new Promise<Word>((resolve) => {
            releaseUpdate = () => resolve({ ...w, id: `${w.id}++` });
          })
      );

      // Make a change
      const flagField = getRegionField(EditDialogTextId.CardFlag);
      await userEvent.type(flagField, "New flag!");

      // Click the save button
      const saveButton = screen.getByTestId(EditDialogId.ButtonSave);
      await userEvent.click(saveButton);

      // Ensure both buttons are disabled and no close yet
      expect(mockUpdateWord).toHaveBeenCalledTimes(1);
      expect(saveButton).toBeDisabled();
      expect(screen.getByTestId(EditDialogId.ButtonCancel)).toBeDisabled();
      expect(mockClose).not.toHaveBeenCalled();

      // Finish the save and ensure one confirm and close
      await act(async () => releaseUpdate());
      expect(mockConfirm).toHaveBeenCalledTimes(1);
      expect(mockClose).toHaveBeenCalledTimes(1);
    });
  });

  test("sense-view toggle button", async () => {
    // Not summary view by default
    expect(screen.queryByTestId(mockSenseStackId)).toBeTruthy();
    expect(screen.queryByTestId(mockSenseSummaryId)).toBeNull();

    // Click to turn on summary view
    const button = screen.getByTestId(EditDialogId.ButtonSensesViewToggle);
    await userEvent.click(button);
    expect(screen.queryByTestId(mockSenseStackId)).toBeNull();
    expect(screen.queryByTestId(mockSenseSummaryId)).toBeTruthy();

    // Click again to turn off summary view
    await userEvent.click(button);
    expect(screen.queryByTestId(mockSenseStackId)).toBeTruthy();
    expect(screen.queryByTestId(mockSenseSummaryId)).toBeNull();
  });
});
