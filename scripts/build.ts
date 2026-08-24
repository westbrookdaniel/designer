import tailwind from "bun-plugin-tailwind";

const result = await Bun.build({
  entrypoints: ["./src/cli.ts"],
  compile: { outfile: "./designer" },
  plugins: [tailwind],
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
