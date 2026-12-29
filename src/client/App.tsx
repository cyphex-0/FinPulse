export function App() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-950 px-6 text-center text-slate-100">
      <div className="max-w-md space-y-4">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-900 ring-1 ring-slate-800">
          <svg
            viewBox="0 0 128 128"
            className="h-9 w-9"
            aria-hidden="true"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M28 74h18l10-26 14 40 12-26h18"
              fill="none"
              stroke="#34d399"
              strokeWidth="10"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">FinPulse</h1>
        <p className="text-sm text-slate-400">
          Installable PWA shell initialized. Offline baseline ready.
        </p>
      </div>
    </main>
  );
}
