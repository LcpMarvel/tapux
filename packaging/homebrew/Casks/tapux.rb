cask "tapux" do
  version "0.1.0"
  sha256 "REPLACE_WITH_DMG_SHA256_FROM_RELEASE"

  url "https://github.com/LcpMarvel/tapux/releases/download/v#{version}/TapUX-#{version}-macos-arm64.dmg"
  name "TapUX"
  desc "Low-fidelity interactive prototyping workbench for Coding Agents and developers"
  homepage "https://github.com/LcpMarvel/tapux"

  depends_on arch: :arm64
  depends_on macos: ">= :ventura"

  app "TapUX.app"
  binary "#{appdir}/TapUX.app/Contents/Resources/app/bin/tapux-mcp"

  zap trash: [
    "~/.tapux",
  ]

  caveats <<~EOS
    TapUX is open-source and distributed without a paid Apple Developer certificate.
    Before launching TapUX.app for the first time on macOS, remove the quarantine attribute:
      xattr -cr /Applications/TapUX.app
  EOS
end
