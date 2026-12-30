import { beforeEach, describe, expect, it, vi } from "vitest";

const createCallObjectMock = vi.hoisted(() => vi.fn());
vi.mock("@daily-co/daily-js", () => ({ default: { createCallObject: createCallObjectMock } }));

type MockCallObject = {
  leave: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  off: ReturnType<typeof vi.fn>;
  join: ReturnType<typeof vi.fn>;
  participants: ReturnType<typeof vi.fn>;
  setLocalAudio: ReturnType<typeof vi.fn>;
  setLocalVideo: ReturnType<typeof vi.fn>;
};

function createMockCallObject(): MockCallObject {
  return {
    leave: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    join: vi.fn().mockResolvedValue(undefined),
    participants: vi.fn().mockReturnValue({}),
    setLocalAudio: vi.fn(),
    setLocalVideo: vi.fn(),
  };
}

describe("daily client managed call lifecycle", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("releases the previous call object before creating a new one", async () => {
    const firstCallObject = createMockCallObject();
    const secondCallObject = createMockCallObject();
    const createCallObject = vi
      .fn()
      .mockReturnValueOnce(firstCallObject)
      .mockReturnValueOnce(secondCallObject);

    createCallObjectMock.mockImplementation(createCallObject);

    const { createManagedCallObject, releaseManagedCallObject } =
      await import("@/lib/daily/client");

    const createdFirst = await createManagedCallObject();
    const createdSecond = await createManagedCallObject();

    expect(createdFirst).toBe(firstCallObject);
    expect(createdSecond).toBe(secondCallObject);
    expect(createCallObject).toHaveBeenCalledTimes(2);
    expect(firstCallObject.leave).toHaveBeenCalledTimes(1);
    expect(firstCallObject.destroy).toHaveBeenCalledTimes(1);

    await releaseManagedCallObject(createdSecond);

    expect(secondCallObject.leave).toHaveBeenCalledTimes(1);
    expect(secondCallObject.destroy).toHaveBeenCalledTimes(1);
  });
});

describe("concurrent Daily creation", () => {
  it("serializes overlapping creates and waits for asynchronous destroy", async () => {
    vi.resetModules();
    let finishDestroy!: () => void;
    const destroyed = new Promise<void>((resolve) => {
      finishDestroy = resolve;
    });
    const first = createMockCallObject();
    first.destroy.mockReturnValue(destroyed);
    const second = createMockCallObject();
    const factory = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    createCallObjectMock.mockImplementation(factory);
    const { createManagedCallObject, releaseManagedCallObject } =
      await import("@/lib/daily/client");
    const one = createManagedCallObject();
    const two = createManagedCallObject();
    await one;
    await vi.waitFor(() => expect(first.destroy).toHaveBeenCalledOnce());
    expect(factory).toHaveBeenCalledOnce();
    finishDestroy();
    const createdSecond = await two;
    expect(createdSecond).toBe(second);
    await releaseManagedCallObject(createdSecond);
    expect(second.destroy).toHaveBeenCalledOnce();
  });
});
