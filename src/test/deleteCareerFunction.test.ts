import { describe, it, expect, vi } from "vitest";
import { handleDeleteCareerRecursiveRequest } from "../../functions/src/deleteCareer";

describe("Cloud Function deleteCareerRecursive (autorizacao e validacao)", () => {
  it("rejeita chamada nao autenticada sem invocar deletePath", async () => {
    const deletePath = vi.fn();
    await expect(
      handleDeleteCareerRecursiveRequest({
        auth: null,
        data: { careerId: "c1" },
        deletePath,
      }),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    expect(deletePath).not.toHaveBeenCalled();
  });

  it("rejeita careerId invalido, path traversal ou payload malformado", async () => {
    const deletePath = vi.fn();
    const invalidPayloads: unknown[] = [
      null,
      {},
      { careerId: "" },
      { careerId: "   " },
      { careerId: "../c2" },
      { careerId: "c1/seasons" },
      { careerId: "c1\\seasons" },
      { careerId: "." },
      { careerId: ".." },
      { careerId: "x".repeat(129) },
    ];

    for (const data of invalidPayloads) {
      await expect(
        handleDeleteCareerRecursiveRequest({
          auth: { uid: "user-a" },
          data,
          deletePath,
        }),
      ).rejects.toMatchObject({ code: "invalid-argument" });
    }
    expect(deletePath).not.toHaveBeenCalled();
  });

  it("usa exclusivamente context.auth.uid ignorando uid/userId arbitrario do payload", async () => {
    const deletePath = vi.fn().mockResolvedValue(undefined);
    const res = await handleDeleteCareerRecursiveRequest({
      auth: { uid: "user-a" },
      data: { careerId: "c1", uid: "victim-b", userId: "victim-b" },
      deletePath,
    });

    expect(res).toEqual({ success: true });
    expect(deletePath).toHaveBeenCalledTimes(1);
    expect(deletePath).toHaveBeenCalledWith("user-a", "c1");
  });

  it("trata falha interna de recursiveDelete como internal sem vazar detalhes", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const deletePath = vi.fn().mockRejectedValue(new Error("sensitive-internal-detail"));

    await expect(
      handleDeleteCareerRecursiveRequest({
        auth: { uid: "user-a" },
        data: { careerId: "c1" },
        deletePath,
      }),
    ).rejects.toMatchObject({
      code: "internal",
      message: "An error occurred while deleting the career.",
    });
    consoleSpy.mockRestore();
  });
});
