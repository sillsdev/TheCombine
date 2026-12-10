import "@testing-library/jest-dom";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import configureMockStore from "redux-mock-store";

import SaveDeferButtons from "goals/MergeDuplicates/MergeDupsStep/SaveDeferButtons";
import { resetTreeToInitial } from "goals/MergeDuplicates/Redux/MergeDupsActions";
import { MergeTreeState } from "goals/MergeDuplicates/Redux/MergeDupsReduxTypes";
import { asyncAdvanceStep } from "goals/Redux/GoalActions";
import { defaultState } from "rootRedux/types";

jest.mock("backend");
jest.mock("goals/Redux/GoalActions");
jest.mock("rootRedux/hooks", () => ({
  ...jest.requireActual("rootRedux/hooks"),
  useAppDispatch: () => mockDispatch,
}));

const mockDispatch = jest.fn();

/** Make dispatch of a thunk reject, as when its backend request fails. */
function mockDispatchRejects(): void {
  mockDispatch.mockImplementation((action: any) =>
    typeof action === "function"
      ? Promise.reject(new Error("Request failed."))
      : action
  );
}

/** Make dispatch of a thunk never settle, as while its backend request is pending. */
function mockDispatchPends(): void {
  mockDispatch.mockImplementation((action: any) =>
    typeof action === "function" ? new Promise(() => {}) : action
  );
}

const mockStore = configureMockStore();

function createMockStore(hasChanges = false): any {
  const { audio, tree } = defaultState.mergeDuplicateGoal;

  const mergeDuplicateGoal: MergeTreeState = {
    ...defaultState.mergeDuplicateGoal,
    audio: hasChanges ? { ...audio, moves: { a: ["b"] } } : audio,
    initialTree: JSON.stringify(tree),
  };

  return mockStore({ ...defaultState, mergeDuplicateGoal });
}

const renderSaveDeferButtons = async (hasChanges: boolean): Promise<void> => {
  render(
    <Provider store={createMockStore(hasChanges)}>
      <SaveDeferButtons />
    </Provider>
  );
};

describe("SaveDeferButtons", () => {
  it("renders all buttons", async () => {
    await renderSaveDeferButtons(false);

    expect(screen.getByText("buttons.saveAndContinue")).toBeInTheDocument();
    expect(screen.getByText("buttons.defer")).toBeInTheDocument();
    expect(screen.getByText("buttons.revertSet")).toBeInTheDocument();
  });

  it("disables revert button when no changes", async () => {
    await renderSaveDeferButtons(false);

    expect(screen.getByText("buttons.revertSet")).toBeDisabled();
  });

  it("enables revert button when changes exist", async () => {
    await renderSaveDeferButtons(true);

    expect(screen.getByText("buttons.revertSet")).toBeEnabled();
  });

  it("shows confirmation dialog when revert is clicked", async () => {
    await renderSaveDeferButtons(true);
    await userEvent.click(screen.getByText("buttons.revertSet"));

    expect(
      screen.getByText("mergeDups.helpText.revertSetDialog")
    ).toBeInTheDocument();
  });

  it("cancels revert when cancel button is clicked", async () => {
    await renderSaveDeferButtons(true);
    await userEvent.click(screen.getByText("buttons.revertSet"));

    // Dialog should be visible
    expect(screen.getByRole("dialog")).toBeVisible();

    await userEvent.click(screen.getByText("buttons.cancel"));

    // After clicking cancel, wait for the dialog to close and be removed from DOM
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("dispatches reset action when confirm is clicked", async () => {
    await renderSaveDeferButtons(true);
    await userEvent.click(screen.getByText("buttons.revertSet"));
    await userEvent.click(screen.getByText("buttons.confirm"));

    expect(mockDispatch).toHaveBeenCalledWith(resetTreeToInitial());
  });

  it("advances to the next set when save succeeds", async () => {
    await renderSaveDeferButtons(true);
    await userEvent.click(screen.getByText("buttons.saveAndContinue"));

    await waitFor(() => expect(asyncAdvanceStep).toHaveBeenCalled());
  });

  it("stays on the set with save re-enabled when the merge fails", async () => {
    mockDispatchRejects();
    await renderSaveDeferButtons(true);
    await userEvent.click(screen.getByText("buttons.saveAndContinue"));

    await waitFor(() =>
      expect(screen.getByText("buttons.saveAndContinue")).toBeEnabled()
    );
    expect(asyncAdvanceStep).not.toHaveBeenCalled();
  });

  it("stays on the set with defer re-enabled when the defer fails", async () => {
    mockDispatchRejects();
    await renderSaveDeferButtons(true);
    await userEvent.click(screen.getByText("buttons.defer"));

    await waitFor(() =>
      expect(screen.getByText("buttons.defer")).toBeEnabled()
    );
    expect(asyncAdvanceStep).not.toHaveBeenCalled();
  });

  it("disables defer while save is loading", async () => {
    mockDispatchPends();
    await renderSaveDeferButtons(true);
    await userEvent.click(screen.getByText("buttons.saveAndContinue"));

    await waitFor(() =>
      expect(screen.getByText("buttons.saveAndContinue")).toBeDisabled()
    );
    expect(screen.getByText("buttons.defer")).toBeDisabled();
  });

  it("disables save while defer is loading", async () => {
    mockDispatchPends();
    await renderSaveDeferButtons(true);
    await userEvent.click(screen.getByText("buttons.defer"));

    await waitFor(() =>
      expect(screen.getByText("buttons.defer")).toBeDisabled()
    );
    expect(screen.getByText("buttons.saveAndContinue")).toBeDisabled();
  });
});
