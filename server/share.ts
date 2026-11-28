import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";

export type ShareMode = "airdrop" | "picker";

/**
 * Fixed macOS JXA script using built-in AppKit NSSharingService / NSSharingServicePicker.
 * File paths are always passed as argv arguments, never interpolated into script source.
 */
const JXA_SHARE_SCRIPT = `
ObjC.import("AppKit");
ObjC.import("Foundation");
ObjC.import("stdlib");

function writeStdout(str) {
  var data = $(str).dataUsingEncoding($.NSUTF8StringEncoding);
  $.NSFileHandle.fileHandleWithStandardOutput.writeData(data);
}

function writeStderr(str) {
  var data = $(str).dataUsingEncoding($.NSUTF8StringEncoding);
  $.NSFileHandle.fileHandleWithStandardError.writeData(data);
}

function run(argv) {
  if (argv.length < 2) {
    writeStderr("Usage: share <airdrop|picker> <file1> [file2 ...]\\n");
    $.exit(1);
  }
  var mode = String(argv[0]);
  var fm = $.NSFileManager.defaultManager;
  var items = $.NSMutableArray.alloc.init;
  for (var i = 1; i < argv.length; i++) {
    var p = String(argv[i]);
    if (!fm.fileExistsAtPath($(p))) {
      writeStderr("File not found: " + p + "\\n");
      $.exit(1);
    }
    items.addObject($.NSURL.fileURLWithPath($(p)));
  }

  var state = { anchorWindow: null, activeService: null, activePicker: null };

  ObjC.registerSubclass({
    name: "LinkHubShareDelegate",
    superclass: "NSObject",
    protocols: [
      "NSApplicationDelegate",
      "NSSharingServiceDelegate",
      "NSSharingServicePickerDelegate"
    ],
    methods: {
      "applicationDidFinishLaunching:": {
        types: ["void", ["id"]],
        implementation: function(_note) {
          var mouse = $.NSEvent.mouseLocation;
          var screens = $.NSScreen.screens;
          var targetScreen = $.NSScreen.mainScreen;
          for (var idx = 0; idx < Number(screens.count); idx++) {
            var screen = screens.objectAtIndex(idx);
            var f = screen.frame;
            if (
              mouse.x >= f.origin.x &&
              mouse.x <= f.origin.x + f.size.width &&
              mouse.y >= f.origin.y &&
              mouse.y <= f.origin.y + f.size.height
            ) {
              targetScreen = screen;
              break;
            }
          }
          var frame;
          if (mode === "picker") {
            frame = $.NSMakeRect(mouse.x, mouse.y, 1, 1);
          } else if (targetScreen) {
            var vf = targetScreen.visibleFrame;
            frame = $.NSMakeRect(
              vf.origin.x + vf.size.width / 2,
              vf.origin.y + vf.size.height / 2,
              1,
              1
            );
          } else {
            frame = $.NSMakeRect(400, 400, 1, 1);
          }

          var win = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(
            frame,
            $.NSWindowStyleMaskBorderless,
            $.NSBackingStoreBuffered,
            false
          );
          win.opaque = false;
          win.backgroundColor = $.NSColor.clearColor;
          win.level = $.NSFloatingWindowLevel;
          win.ignoresMouseEvents = true;
          win.collectionBehavior =
            $.NSWindowCollectionBehaviorCanJoinAllSpaces |
            $.NSWindowCollectionBehaviorTransient;
          win.makeKeyAndOrderFront(null);
          state.anchorWindow = win;

          $.NSApp.activateIgnoringOtherApps(true);

          $.NSTimer.scheduledTimerWithTimeIntervalTargetSelectorUserInfoRepeats(
            300,
            this,
            "linkHubAutoTerminate:",
            null,
            false
          );

          if (mode === "airdrop") {
            var service = $.NSSharingService.sharingServiceNamed(
              $.NSSharingServiceNameSendViaAirDrop
            );
            if (!service) {
              writeStderr("AirDrop sharing service unavailable\\n");
              $.exit(2);
            }
            if (!service.canPerformWithItems(items)) {
              writeStderr("AirDrop cannot perform with the selected items\\n");
              $.exit(3);
            }
            service.delegate = this;
            state.activeService = service;
            writeStdout("READY\\n");
            service.performWithItems(items);
          } else {
            var contentView = win.contentView;
            if (!contentView) {
              writeStderr("Missing anchor view\\n");
              $.exit(2);
            }
            var picker = $.NSSharingServicePicker.alloc.initWithItems(items);
            picker.delegate = this;
            state.activePicker = picker;
            writeStdout("READY\\n");
            picker.showRelativeToRectOfViewPreferredEdge(
              $.NSZeroRect,
              contentView,
              $.NSMinYEdge
            );
          }
        }
      },
      "linkHubAutoTerminate:": {
        types: ["void", ["id"]],
        implementation: function(_timer) {
          $.NSApp.terminate(null);
        }
      },
      "sharingServicePicker:didChooseSharingService:": {
        types: ["void", ["id", "id"]],
        implementation: function(_picker, service) {
          if (!service || service.isNil()) {
            $.NSTimer.scheduledTimerWithTimeIntervalTargetSelectorUserInfoRepeats(
              0.15,
              this,
              "linkHubAutoTerminate:",
              null,
              false
            );
          } else {
            state.activeService = service;
          }
        }
      },
      "sharingServicePicker:delegateForSharingService:": {
        types: ["id", ["id", "id"]],
        implementation: function(_picker, _service) {
          return this;
        }
      },
      "sharingService:sourceWindowForShareItems:sharingContentScope:": {
        types: ["id", ["id", "id", "^q"]],
        implementation: function(_service, _items, _scopePtr) {
          return state.anchorWindow;
        }
      },
      "sharingService:didShareItems:": {
        types: ["void", ["id", "id"]],
        implementation: function(_service, _items) {
          $.NSTimer.scheduledTimerWithTimeIntervalTargetSelectorUserInfoRepeats(
            0.2,
            this,
            "linkHubAutoTerminate:",
            null,
            false
          );
        }
      },
      "sharingService:didFailToShareItems:error:": {
        types: ["void", ["id", "id", "id"]],
        implementation: function(_service, _items, _error) {
          $.NSTimer.scheduledTimerWithTimeIntervalTargetSelectorUserInfoRepeats(
            0.2,
            this,
            "linkHubAutoTerminate:",
            null,
            false
          );
        }
      }
    }
  });

  var app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  app.delegate = $.LinkHubShareDelegate.alloc.init;
  app.run;
}
`;

export function buildShareCommand(mode: ShareMode, filePath: string) {
  return {
    executable: "/usr/bin/osascript",
    args: ["-l", "JavaScript", "-e", JXA_SHARE_SCRIPT, "--", mode, filePath],
  };
}

export async function shareLocalFile(filePath: string, mode: ShareMode): Promise<void> {
  if (process.platform !== "darwin") {
    throw new Error("Share and AirDrop require a macOS daemon host.");
  }
  const info = await stat(filePath);
  if (!info.isFile()) {
    throw new Error("Only files can be shared.");
  }

  const command = buildShareCommand(mode, filePath);

  await new Promise<void>((resolve, reject) => {
    const child = spawn(command.executable, command.args, {
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let settled = false;
    let stderrBuf = "";
    let stdoutBuf = "";

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout?.removeAllListeners();
      child.stderr?.removeAllListeners();
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
      if (err) reject(err);
      else resolve();
    };

    const timer = setTimeout(() => {
      finish(
        new Error(
          mode === "airdrop"
            ? "Timed out opening AirDrop."
            : "Timed out opening the system share menu.",
        ),
      );
    }, 6000);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf8");
      if (stdoutBuf.includes("READY")) {
        finish();
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderrBuf += chunk.toString("utf8");
    });

    child.once("error", (err) => {
      finish(err);
    });

    child.once("exit", (code) => {
      if (!settled) {
        const detail = stderrBuf.trim() || `osascript share helper exited with code ${code ?? "unknown"}`;
        finish(new Error(detail));
      }
    });
  });
}
