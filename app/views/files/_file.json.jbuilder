# A file an interactive loads (Content::FileBehavior). `text` says which of the
# two it is: a text file carries its `source`; an upload only where to fetch it.
json.extract! file, :id, :ref, :path
json.text file.text_file?
json.source file.source if file.text_file?
json.content_type file.served_content_type
json.byte_size file.file_byte_size
json.url project_file_project_path(file.project, path: file.path)
