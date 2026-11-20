package models

import "testing"

func TestCategoryValidate(t *testing.T) {
	tests := []struct {
		name    string
		cat     Category
		wantErr bool
	}{
		{
			name:    "valid category",
			cat:     Category{Name: "Projects", Color: "#3b82f6"},
			wantErr: false,
		},
		{
			name:    "empty name",
			cat:     Category{Name: "   ", Color: "#3b82f6"},
			wantErr: true,
		},
		{
			name:    "short hex color",
			cat:     Category{Name: "Projects", Color: "#abc"},
			wantErr: false,
		},
		{
			name:    "named color rejected",
			cat:     Category{Name: "Projects", Color: "red"},
			wantErr: true,
		},
		{
			name:    "style injection rejected",
			cat:     Category{Name: "Projects", Color: `#fff"><img src=x onerror=alert(1)>`},
			wantErr: true,
		},
		{
			name:    "empty color",
			cat:     Category{Name: "Projects", Color: "   "},
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := tt.cat.Validate()
			if (err != nil) != tt.wantErr {
				t.Errorf("Validate() error = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}
