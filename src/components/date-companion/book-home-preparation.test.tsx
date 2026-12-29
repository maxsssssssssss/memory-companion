import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompanionHome } from "./companion-home";
import { clearBookHomeReading } from "./book-home-reading-state";

const fetchCatalog = vi.fn<typeof fetch>();
const access = vi.fn();
function home(personKey = "one", verifyingPerson = false) {
  return <CompanionHome currentInteraction={null} uploadState={{status:"idle"}} onRetryRead={vi.fn()}
    onUpload={vi.fn(async () => true)} relationshipName="一起在文具店偶遇的朋友"
    homeContent={{status:"empty",quiet:true}}
    book={{lastSaved:null,scopeKey:"account",relationshipId:"current",personKey,verifyingPerson,
      href:path=>path,onPreparationAccess:access}} />;
}
const catalog = (id?: string) => Response.json({preparations:[
  {id:"other",relationshipId:"different",status:"active",items:[]},
  ...(id ? [{id,relationshipId:"current",status:"active",items:[]}] : [])
]});
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const row = () => document.querySelector("[data-preparation]")!;

describe("calendar preparation read", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch",fetchCatalog);
  });
  afterEach(() => {
    cleanup();
    clearBookHomeReading();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it.each([0,50,150,300,1000,3000])("starts now and only announces slow reads after 200ms (%ims)", async ms => {
    fetchCatalog.mockImplementationOnce(()=>new Promise(resolve=>setTimeout(()=>resolve(catalog("today")),ms)));
    render(home());
    expect(fetchCatalog).toHaveBeenCalledOnce();
    expect(row().querySelector("a")).toBeNull();
    await tick(Math.min(ms,199));
    expect(screen.queryByText(/正在读取准备手帐|打开准备手帐/)).toBeNull();
    if (ms > 199) {
      await tick(1);
      expect(screen.getByText("正在读取准备手帐…")).toBeVisible();
      expect(row().querySelector("a")).toBeNull();
      await tick(ms-200);
    }
    await tick(201);
    expect(screen.queryByText(/正在读取准备手帐/)).toBeNull();
    expect(screen.getByRole("link",{name:"继续准备"})).toHaveAttribute("href","/date-companion/a/prepare?preparation=today");
    expect(access).toHaveBeenCalledWith(true);
  });

  it("never opens a draft on failure, permits retry and omits an empty divider", async () => {
    fetchCatalog.mockResolvedValueOnce(new Response("",{status:503})).mockResolvedValueOnce(catalog());
    render(home());
    await tick(300);
    expect(row().querySelector("a")).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:/准备暂时未能读取/}));
    await tick(10);
    expect(screen.getByRole("link",{name:"开始准备"})).toHaveAttribute("href","/date-companion/a/prepare?draft=new");
    expect(row()).not.toHaveAttribute("data-summary");
    expect(screen.queryByText(/暂时没有可展示/)).toBeNull();
    expect(screen.getByRole("heading",{name:"和一起在文具店偶遇的朋友的见面"}).textContent).toMatch(/的见面$/);
  });

  it("aborts on verification and ignores a late catalog from the old mapping", async () => {
    let resolve!: (r: Response) => void;
    fetchCatalog.mockImplementationOnce(()=>new Promise(done=>{resolve=done;})).mockResolvedValueOnce(catalog());
    const view = render(home());
    const signal=fetchCatalog.mock.calls[0][1]?.signal;
    view.rerender(home("one",true));
    expect(signal?.aborted).toBe(true);
    await tick(230);
    expect(row().querySelector("a")).toBeNull();
    view.rerender(home("two"));
    await tick(1);
    await act(async()=>resolve(catalog("prior")));
    expect(screen.queryByRole("link",{name:"继续准备"})).toBeNull();
    expect(screen.getByRole("link",{name:"开始准备"})).toBeVisible();
    expect(access).toHaveBeenCalledOnce();
  });
});
