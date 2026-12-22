import { afterEach, expect, spyOn, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import LoginPage from "@/app/(auth)/login/page";
import * as Auth from "@/hooks/useAuth";
import * as Suggestions from "@/hooks/useLoginHandleSuggestions";

const restores: (() => void)[] = [];
afterEach(() => { cleanup(); restores.splice(0).reverse().forEach(restore => restore()); });

test("shows an outage message and lets the reader retry when metadata returns 500", async () => {
  const signIn = async () => { throw new TypeError("Failed to fetch client metadata: 500"); };
  const auth = spyOn(Auth, "useAuth").mockReturnValue({ signIn } as unknown as ReturnType<typeof Auth.useAuth>);
  const suggestions = spyOn(Suggestions, "useLoginHandleSuggestions").mockReturnValue({ data: [], isFetching: false } as unknown as ReturnType<typeof Suggestions.useLoginHandleSuggestions>);
  restores.push(() => auth.mockRestore(), () => suggestions.mockRestore());
  render(<LoginPage />);
  fireEvent.change(screen.getByLabelText("Handle"), { target: { value: "reader.example" } });
  const submit = screen.getByRole("button", { name: "Continue with ATProto" });
  fireEvent.submit(submit.closest("form")!);
  expect((await screen.findByRole("alert")).textContent).toContain("temporarily unavailable");
  expect(screen.queryByText(/client metadata/)).toBeNull();
  expect((submit as HTMLButtonElement).disabled).toBe(false);
});
