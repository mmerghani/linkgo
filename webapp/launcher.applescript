-- Linkgo launcher (macOS applet)
--
-- Double-click Linkgo.app to:
--   1. start webapp/server.py in the background (detached, survives the app closing)
--   2. open http://127.0.0.1:8791 in your default browser
--
-- Double-click again while it is running: it just reopens the page.
-- To stop the server, use the Quit Linkgo button in the page itself.
-- Everything is done through the app and the browser — no terminal window, ever.
--
-- Rebuild after editing: sh webapp/build_app.sh

property portNumber : 8791

on run
	set supportPath to (POSIX path of (path to application support folder from user domain)) & "Linkgo"
	try
		do shell script "mkdir -p " & quoted form of supportPath
	end try
	set logPath to supportPath & "/server.log"
	set pidPath to supportPath & "/server.pid"

	if my serverUp() then
		open location "http://127.0.0.1:" & portNumber & "/"
		return
	end if

	set projectPath to my projectDirectory()

	if projectPath is "" then
		display dialog "Linkgo cannot find its files." & return & return & "Install Linkgo with the one-line installer from the repository, or keep Linkgo.app inside a clone that has been set up with:" & return & return & "uv sync" & return & "sh webapp/build_app.sh" buttons {"OK"} default button 1 with title "Linkgo" with icon stop
		return
	end if

	set pythonBin to projectPath & "/.venv/bin/python"
	set serverFile to projectPath & "/webapp/server.py"

	if not my fileExists(pythonBin) then
		display dialog "Linkgo cannot find its Python environment." & return & return & "In the Linkgo folder run:" & return & return & "uv sync" & return & "sh webapp/build_app.sh" buttons {"OK"} default button 1 with title "Linkgo" with icon stop
		return
	end if

	-- Ask for Downloads access while this applet is the front process: macOS attributes
	-- the permission to Linkgo's bundle, and the server it spawns inherits it.
	if not my downloadsReadable() then
		set answer to display dialog "Linkgo needs permission to read your Downloads folder so Import from Downloads can list files." & return & return & "Open System Settings › Privacy & Security › Files and Folders and switch Linkgo on." buttons {"Open Settings", "Continue"} default button "Open Settings" with title "Linkgo" with icon caution
		if button returned of answer is "Open Settings" then
			open location "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders"
		end if
	end if

	try
		do shell script "cd " & quoted form of projectPath & " ; nohup " & quoted form of pythonBin & " " & quoted form of serverFile & " >> " & quoted form of logPath & " 2>&1 & echo $! > " & quoted form of pidPath
	on error errText
		display dialog "Linkgo could not start." & return & return & errText buttons {"OK"} default button 1 with title "Linkgo" with icon stop
		return
	end try

	set ready to false
	repeat 30 times
		if my serverUp() then
			set ready to true
			exit repeat
		end if
		delay 0.5
	end repeat

	if ready then
		open location "http://127.0.0.1:" & portNumber & "/"
	else
		display dialog "Linkgo did not answer on port " & portNumber & "." & return & return & "Log file:" & return & logPath buttons {"OK"} default button 1 with title "Linkgo" with icon stop
	end if
end run

on projectDirectory()
	-- Installed from a release: the source and its environment live in Application
	-- Support, so Linkgo.app can sit anywhere (normally /Applications).
	set supportPath to (POSIX path of (path to application support folder from user domain)) & "Linkgo"
	if my fileExists(supportPath & "/app/.venv/bin/python") then
		return supportPath & "/app"
	end if
	-- Running from a clone: the environment sits next to the app, as before.
	set appPath to POSIX path of (path to me)
	set parentPath to do shell script "dirname " & quoted form of appPath
	if my fileExists(parentPath & "/.venv/bin/python") then
		return parentPath
	end if
	return ""
end projectDirectory

on downloadsReadable()
	try
		do shell script "ls " & quoted form of (POSIX path of (path to downloads folder)) & " > /dev/null"
		return true
	on error
		return false
	end try
end downloadsReadable

on serverUp()
	try
		set httpCode to do shell script "/usr/bin/curl -s -m 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:" & portNumber & "/"
		return (httpCode is "200")
	on error
		return false
	end try
end serverUp

on fileExists(posixPath)
	try
		do shell script "test -x " & quoted form of posixPath
		return true
	on error
		return false
	end try
end fileExists
