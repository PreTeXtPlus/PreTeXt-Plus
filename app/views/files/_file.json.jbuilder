# A file an interactive loads, or a data file (Content::FileBehavior). `text` says
# how it is kept: a text file carries its `source`; an upload only where to fetch it.
json.extract! file, :id, :ref, :path, :title
json.text file.text_file?
json.source file.source if file.text_file?
json.content_type file.served_content_type
json.byte_size file.file_byte_size
json.url project_file_project_path(file.project, path: file.path)
