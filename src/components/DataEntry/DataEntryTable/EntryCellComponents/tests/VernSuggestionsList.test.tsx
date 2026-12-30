import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactElement, useState } from "react";

import VernWithSuggestions from "components/DataEntry/DataEntryTable/EntryCellComponents/VernWithSuggestions";
import { newWritingSystem } from "types/writingSystem";

function VernField(): ReactElement {
  const [value, setValue] = useState("");
  return (
    <VernWithSuggestions
      vernacular={value}
      updateVernField={setValue}
      suggestedVerns={value === "cat" ? ["cats", "cot"] : []}
      handleEnter={jest.fn()}
      onBlur={jest.fn()}
      vernacularLang={newWritingSystem()}
      textFieldId="test-vern"
    />
  );
}

it("shows both prefix and similar words before and after reopening", async () => {
  const user = userEvent.setup();
  render(<VernField />);
  const input = screen.getByRole("combobox");
  const options = () => screen.getAllByRole("option").map((o) => o.textContent);

  await user.type(input, "cat");
  expect(options()).toEqual(["cats", "cot"]);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("listbox")).toBeNull();
  await user.click(input);
  expect(options()).toEqual(["cats", "cot"]);
  await user.click(screen.getByRole("option", { name: "cot" }));
  expect(input).toHaveValue("cot");
});
