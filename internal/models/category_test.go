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
