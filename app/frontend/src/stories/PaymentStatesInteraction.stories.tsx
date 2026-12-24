import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { ErrorState } from "../components/payment-states/ErrorState";
import { LoadingState } from "../components/payment-states/LoadingState";

const meta: Meta<typeof ErrorState> = {
  title: "Payment States/Interaction",
  component: ErrorState,
  args: { message: "Network request failed", onRetry: fn(), retryCount: 0 },
};
export default meta;
type Story = StoryObj<typeof ErrorState>;

export const RetryFirstAttempt: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("alert")).toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Try Again" }));
    await expect(args.onRetry).toHaveBeenCalledTimes(1);
    await expect(canvas.queryByText(/Multiple failures detected/)).toBeNull();
  },
};

export const MultipleFailuresBoundary: Story = {
  args: { retryCount: 2 },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/Multiple failures detected/)).toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Retry (Attempt 3)" }));
    await expect(args.onRetry).toHaveBeenCalledTimes(1);
    await expect(canvas.getByRole("link", { name: "Go Home" })).toHaveAttribute("href", "/");
  },
};

export const OneFailureBelowBoundary: Story = {
  args: { retryCount: 1 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByText(/Multiple failures detected/)).toBeNull();
    await expect(canvas.getByRole("button", { name: "Retry (Attempt 2)" })).toBeInTheDocument();
  },
};

export const Loading: StoryObj<typeof LoadingState> = {
  render: () => <LoadingState />,
};
